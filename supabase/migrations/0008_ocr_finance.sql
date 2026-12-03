-- 0008: document (OCR) checks, Finance role, payment listings. Self-testing, all-or-nothing.
--
-- What this adds
--  * attachment_checks: the server's OCR cross-check of each uploaded document against the amount the
--    requester typed. Written ONLY through record_attachment_check(), which needs a server-only secret
--    (its SHA-256 is stored below; the secret itself lives in the OCR_SHARED_SECRET environment variable).
--  * Role 'finance': reads all requests/approvals/attachments/audit, prepares payments, cannot approve.
--  * ref_no: human-readable reference for every request (PR-2026-00001).
--  * Payments: payee bank details are entered by Finance only; payment listings (batches) snapshot every
--    line, prevent double payment, and enforce maker-checker (the person who entered the bank details
--    cannot release the listing that contains them; setting payment_maker_checker = 'false' switches that off).
--  * Bank account numbers are readable only through Finance-only functions and are masked in the audit trail.
--
-- Requires 0007. One transaction, and it tests itself at the end: if any check fails nothing is applied.

begin;

drop trigger if exists pr_guard on public.purchase_requests;

-- 1. Settings --------------------------------------------------------------------------------------
insert into public.app_settings (key, value) values
  ('payment_maker_checker', 'true'),
  ('ocr_secret_sha256', 'edc970fce2826167cab4ce83e17bb708fecdc9936a402470157361325ba3e785')
on conflict (key) do nothing;

-- The OCR secret hash is not readable by app users.
drop policy if exists "settings_read" on public.app_settings;
create policy "settings_read" on public.app_settings for select to authenticated
  using (key <> 'ocr_secret_sha256');

-- 2. Finance role ------------------------------------------------------------------------------------
create or replace function public.is_finance() returns boolean
language sql stable as $$ select public.app_role() in ('finance', 'admin') $$;

create or replace function public.set_user_role(p_user uuid, p_role text, p_limit numeric default null)
returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  v_meta jsonb;
  v_old_role text;
  v_old_limit numeric;
  v_limit numeric := p_limit;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_role not in ('requester', 'approver', 'finance', 'admin') then raise exception 'invalid_role'; end if;
  if v_limit is not null and (v_limit < 0 or v_limit > 999999999.99) then raise exception 'invalid_limit'; end if;
  if p_role in ('requester', 'finance') then v_limit := null; end if;

  perform 1 from auth.users where raw_app_meta_data ->> 'role' = 'admin' for update;

  select coalesce(u.raw_app_meta_data, '{}'::jsonb) into v_meta from auth.users u where u.id = p_user;
  if not found then raise exception 'user_not_found'; end if;
  v_old_role := coalesce(v_meta ->> 'role', 'requester');
  v_old_limit := nullif(v_meta ->> 'approval_limit', '')::numeric;

  if v_old_role = 'admin' and p_role <> 'admin'
     and (select count(*) from auth.users where raw_app_meta_data ->> 'role' = 'admin') <= 1 then
    raise exception 'last_admin';
  end if;

  v_meta := v_meta - 'role' - 'approval_limit';
  if p_role <> 'requester' then v_meta := v_meta || jsonb_build_object('role', p_role); end if;
  if v_limit is not null then v_meta := v_meta || jsonb_build_object('approval_limit', v_limit); end if;
  update auth.users set raw_app_meta_data = v_meta where id = p_user;

  insert into public.audit_logs (user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'update', 'user', p_user, jsonb_build_object(
    'role_from', v_old_role, 'role_to', p_role, 'limit_from', v_old_limit, 'limit_to', v_limit));
end $$;

-- 3. Reference numbers --------------------------------------------------------------------------------
create sequence if not exists public.request_ref_seq;
alter table public.purchase_requests add column if not exists ref_no text;

do $$
declare r record;
begin
  for r in select id, created_at from public.purchase_requests where ref_no is null order by created_at, id loop
    update public.purchase_requests
    set ref_no = 'PR-' || to_char(r.created_at at time zone 'Asia/Kuala_Lumpur', 'YYYY') || '-'
                 || lpad(nextval('public.request_ref_seq')::text, 5, '0')
    where id = r.id;
  end loop;
end $$;
alter table public.purchase_requests alter column ref_no set not null;
create unique index if not exists purchase_requests_ref_no_key on public.purchase_requests (ref_no);

create or replace function public.pr_before_insert() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare
  v_email text;
  v_name text;
begin
  new.ref_no := 'PR-' || to_char(now() at time zone 'Asia/Kuala_Lumpur', 'YYYY') || '-'
                || lpad(nextval('public.request_ref_seq')::text, 5, '0');
  if auth.uid() is not null then
    select u.email, coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1))
      into v_email, v_name
    from auth.users u where u.id = auth.uid();
    new.user_id := auth.uid();
    new.status := 'pending';
    new.requester_name := v_name;
    new.requester_email := v_email;
    if new.currency = 'MYR' then
      new.amount_myr := new.amount;
    elsif new.amount_myr is null then
      raise exception 'amount_myr_required';
    end if;
  end if;
  return new;
end $$;

create or replace function public.pr_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs (user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'create', 'purchase_request', new.id, jsonb_build_object(
    'ref_no', new.ref_no, 'amount', new.amount, 'currency', new.currency, 'amount_myr', new.amount_myr,
    'category', new.category, 'vendor', new.vendor, 'routine', new.routine,
    'requested_by', new.requester_name));
  return null;
end $$;

create or replace function public.pr_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.id is distinct from old.id
     or new.user_id is distinct from old.user_id
     or new.title is distinct from old.title
     or new.description is distinct from old.description
     or new.amount is distinct from old.amount
     or new.currency is distinct from old.currency
     or new.amount_myr is distinct from old.amount_myr
     or new.vendor is distinct from old.vendor
     or new.routine is distinct from old.routine
     or new.created_at is distinct from old.created_at
     or new.requester_name is distinct from old.requester_name
     or new.requester_email is distinct from old.requester_email
     or new.ref_no is distinct from old.ref_no then
    raise exception 'request_immutable: submitted requests cannot be edited';
  end if;
  if new.status is distinct from old.status then
    if not (old.status = 'pending' and new.status in ('approved', 'rejected')
            and coalesce(current_setting('app.deciding', true), '') = '1') then
      raise exception 'status_change_not_allowed: decisions are made with decide_request()';
    end if;
  end if;
  if new.category is distinct from old.category
     and coalesce(current_setting('app.renaming', true), '') <> '1' then
    raise exception 'category_change_not_allowed: rename categories with rename_category()';
  end if;
  return new;
end $$;

create trigger pr_guard before update on public.purchase_requests
  for each row execute function public.pr_guard();

-- 4. Finance can read what it needs ---------------------------------------------------------------------
drop policy if exists "requests_select" on public.purchase_requests;
create policy "requests_select" on public.purchase_requests for select to authenticated
  using (user_id = auth.uid() or public.is_approver() or public.is_finance());

drop policy if exists "approvals_select" on public.approvals;
create policy "approvals_select" on public.approvals for select to authenticated
  using (public.is_approver() or public.is_finance() or exists (
    select 1 from public.purchase_requests r where r.id = approvals.request_id and r.user_id = auth.uid()
  ));

drop policy if exists "audit_select" on public.audit_logs;
create policy "audit_select" on public.audit_logs for select to authenticated
  using (
    public.is_approver()
    or public.is_finance()
    or user_id = auth.uid()
    or exists (select 1 from public.purchase_requests r where r.id = audit_logs.entity_id and r.user_id = auth.uid())
  );

drop policy if exists "attachments_read" on storage.objects;
create policy "attachments_read" on storage.objects for select to authenticated
  using (bucket_id = 'attachments'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_approver() or public.is_finance()));

-- 5. Document (OCR) checks -------------------------------------------------------------------------------
create table if not exists public.attachment_checks (
  attachment_id uuid primary key references public.request_attachments (id) on delete cascade,
  request_id uuid not null references public.purchase_requests (id),
  status text not null check (status in ('verified', 'probable', 'mismatch', 'unreadable', 'unsupported', 'error')),
  entered_amount numeric(14,2) not null,
  entered_currency text not null,
  found_amounts numeric[] not null default '{}',
  strong_amounts numeric[] not null default '{}',
  best_match numeric(14,2),
  engine text,
  requester_confirmed boolean not null default false,
  requester_note text check (requester_note is null or char_length(requester_note) <= 500),
  checked_at timestamptz not null default now()
);
create index if not exists attachment_checks_request_idx on public.attachment_checks (request_id);
alter table public.attachment_checks enable row level security;
drop policy if exists "checks_select" on public.attachment_checks;
create policy "checks_select" on public.attachment_checks for select to authenticated
  using (exists (select 1 from public.purchase_requests r where r.id = attachment_checks.request_id));
revoke all on public.attachment_checks from anon;
revoke insert, update, delete, truncate on public.attachment_checks from authenticated;

create or replace function public.record_attachment_check(
  p_secret text, p_attachment uuid, p_status text, p_found numeric[], p_strong numeric[],
  p_best numeric, p_engine text, p_confirmed boolean, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_hash text;
  v_req uuid;
  r record;
begin
  if auth.uid() is null then raise exception 'forbidden'; end if;
  select s.value into v_hash from public.app_settings s where s.key = 'ocr_secret_sha256';
  if v_hash is null or p_secret is null or encode(sha256(convert_to(p_secret, 'UTF8')), 'hex') <> v_hash then
    raise exception 'invalid_secret';
  end if;
  if p_status is null or p_status not in ('verified', 'probable', 'mismatch', 'unreadable', 'unsupported', 'error') then
    raise exception 'invalid_status';
  end if;
  if coalesce(cardinality(p_found), 0) > 200 or coalesce(cardinality(p_strong), 0) > 200 then
    raise exception 'invalid_status';
  end if;
  if p_note is not null and char_length(btrim(p_note)) > 500 then raise exception 'invalid_status'; end if;

  select ra.request_id into v_req from public.request_attachments ra where ra.id = p_attachment;
  if not found then raise exception 'not_found'; end if;
  select pr.user_id, pr.amount, pr.currency into r from public.purchase_requests pr where pr.id = v_req;
  if r.user_id is distinct from auth.uid() then raise exception 'forbidden'; end if;

  insert into public.attachment_checks as c
    (attachment_id, request_id, status, entered_amount, entered_currency, found_amounts, strong_amounts,
     best_match, engine, requester_confirmed, requester_note)
  values (p_attachment, v_req, p_status, r.amount, r.currency, coalesce(p_found, '{}'), coalesce(p_strong, '{}'),
          p_best, left(p_engine, 40), coalesce(p_confirmed, false), nullif(btrim(p_note), ''))
  on conflict (attachment_id) do update
    set status = excluded.status, found_amounts = excluded.found_amounts, strong_amounts = excluded.strong_amounts,
        best_match = excluded.best_match, engine = excluded.engine,
        requester_confirmed = excluded.requester_confirmed, requester_note = excluded.requester_note,
        checked_at = now()
    where c.status = 'error';

  if found then
    insert into public.audit_logs (user_id, action, entity_type, entity_id, details)
    values (auth.uid(), 'doc_check', 'purchase_request', v_req, jsonb_build_object(
      'attachment', p_attachment, 'status', p_status, 'entered', r.amount, 'best', p_best,
      'confirmed', coalesce(p_confirmed, false)));
  end if;
end $$;

-- Worst document-check result for a request: none | not_checked | mismatch | error | unreadable |
-- unsupported | probable | verified.
create or replace function public.request_doc_check(p_request uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_worst text;
begin
  if not exists (select 1 from public.request_attachments ra where ra.request_id = p_request) then
    return 'none';
  end if;
  select c.status into v_worst
  from public.attachment_checks c
  where c.request_id = p_request
  order by array_position(array['mismatch', 'error', 'unreadable', 'unsupported', 'probable', 'verified'], c.status)
  limit 1;
  if v_worst = 'mismatch' then return 'mismatch'; end if;
  if exists (select 1 from public.request_attachments ra
             where ra.request_id = p_request
               and not exists (select 1 from public.attachment_checks c where c.attachment_id = ra.id)) then
    return 'not_checked';
  end if;
  return coalesce(v_worst, 'not_checked');
end $$;

-- 6. Payments --------------------------------------------------------------------------------------------
create or replace function public.is_valid_bank(p text) returns boolean
language sql immutable as $$
  select p = any (array['Maybank', 'CIMB Bank', 'Public Bank', 'RHB Bank', 'Hong Leong Bank', 'AmBank',
    'Bank Islam', 'Bank Rakyat', 'Bank Muamalat', 'Affin Bank', 'Alliance Bank', 'OCBC Bank', 'UOB', 'HSBC',
    'Standard Chartered', 'Citibank', 'BSN', 'Agrobank', 'MBSB Bank'])
$$;

create sequence if not exists public.payment_batch_seq;

create table if not exists public.payment_batches (
  id uuid primary key default gen_random_uuid(),
  batch_no text not null unique,
  currency text not null check (currency in ('MYR', 'USD', 'SGD', 'EUR', 'GBP')),
  row_count integer not null check (row_count between 1 and 500),
  total_amount numeric(16,2) not null check (total_amount > 0),
  created_by uuid not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  status text not null default 'exported' check (status in ('exported', 'paid', 'void')),
  paid_at timestamptz,
  paid_by uuid,
  void_reason text,
  voided_at timestamptz,
  voided_by uuid
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique references public.purchase_requests (id),
  payee_name text not null check (char_length(payee_name) between 2 and 100),
  bank_name text not null check (public.is_valid_bank(bank_name)),
  account_no text not null check (account_no ~ '^[0-9]{5,20}$'),
  payment_ref text not null check (char_length(payment_ref) between 1 and 20 and payment_ref ~ '^[A-Za-z0-9 /-]+$'),
  entered_by uuid not null,
  entered_by_name text not null,
  entered_at timestamptz not null default now(),
  batch_id uuid references public.payment_batches (id),
  status text not null default 'ready' check (status in ('ready', 'exported', 'paid')),
  paid_at timestamptz
);

create table if not exists public.payment_batch_lines (
  batch_id uuid not null references public.payment_batches (id),
  line integer not null,
  request_id uuid not null references public.purchase_requests (id),
  ref_no text not null,
  title text not null,
  vendor text,
  requester_name text,
  approver_name text,
  approved_at timestamptz,
  payee_name text not null,
  bank_name text not null,
  account_no text not null,
  payment_ref text not null,
  amount numeric(14,2) not null,
  currency text not null,
  doc_check text not null,
  primary key (batch_id, line)
);

alter table public.payment_batches enable row level security;
alter table public.payments enable row level security;
alter table public.payment_batch_lines enable row level security;
-- No policies and no privileges: these tables are reachable only through the Finance-only functions below.
revoke all on public.payment_batches, public.payments, public.payment_batch_lines from anon, authenticated;

drop trigger if exists payment_batch_lines_append_only on public.payment_batch_lines;
create trigger payment_batch_lines_append_only before update or delete on public.payment_batch_lines
  for each row execute function public.forbid_change();

create or replace function public.mask_account(p text) returns text
language sql immutable as $$
  select case when p is null then null
              else repeat('*', greatest(char_length(p) - 4, 0)) || right(p, 4) end
$$;

create or replace function public.actor_name() returns text
language sql stable security definer set search_path = public, auth as $$
  select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1))
  from auth.users u where u.id = auth.uid()
$$;

create or replace function public.finance_payment_queue(p_currency text default 'MYR')
returns table (request_id uuid, ref_no text, title text, vendor text, amount numeric, currency text,
               amount_myr numeric, requester_name text, approved_at timestamptz, approver_name text,
               doc_check text, attachment_count integer, payment_id uuid, payment_status text,
               payee_name text, bank_name text, account_masked text, payment_ref text,
               entered_by_name text, batch_no text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_finance() then raise exception 'forbidden'; end if;
  return query
    select pr.id, pr.ref_no, pr.title, pr.vendor, pr.amount, pr.currency, pr.amount_myr, pr.requester_name,
           a.created_at, a.approver_name, public.request_doc_check(pr.id),
           (select count(*)::integer from public.request_attachments ra where ra.request_id = pr.id),
           p.id, p.status, p.payee_name, p.bank_name, public.mask_account(p.account_no), p.payment_ref,
           p.entered_by_name, b.batch_no
    from public.purchase_requests pr
    left join public.approvals a on a.request_id = pr.id
    left join public.payments p on p.request_id = pr.id
    left join public.payment_batches b on b.id = p.batch_id
    where pr.status = 'approved' and pr.currency = p_currency
    order by pr.ref_no;
end $$;

create or replace function public.save_payee_details(
  p_request uuid, p_payee text, p_bank text, p_account text, p_ref text)
returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  r public.purchase_requests%rowtype;
  v_pay public.payments%rowtype;
  v_payee text := btrim(regexp_replace(coalesce(p_payee, ''), '\s+', ' ', 'g'));
  v_account text := regexp_replace(coalesce(p_account, ''), '[\s-]', '', 'g');
  v_ref text := nullif(btrim(coalesce(p_ref, '')), '');
  v_name text;
  v_pid uuid;
begin
  if not public.is_finance() then raise exception 'forbidden'; end if;
  select * into r from public.purchase_requests where id = p_request;
  if not found then raise exception 'not_found'; end if;
  if r.status <> 'approved' then raise exception 'not_approved'; end if;
  if char_length(v_payee) < 2 or char_length(v_payee) > 100 or v_payee ~ '[[:cntrl:]]' then
    raise exception 'invalid_payee';
  end if;
  if p_bank is null or not public.is_valid_bank(p_bank) then raise exception 'invalid_bank'; end if;
  if v_account !~ '^[0-9]{5,20}$' then raise exception 'invalid_account'; end if;
  v_ref := coalesce(v_ref, r.ref_no);
  if char_length(v_ref) > 20 or v_ref !~ '^[A-Za-z0-9 /-]+$' then raise exception 'invalid_ref'; end if;

  select * into v_pay from public.payments where request_id = p_request for update;
  if found and v_pay.status <> 'ready' then raise exception 'wrong_status'; end if;
  v_name := public.actor_name();

  insert into public.payments as p (request_id, payee_name, bank_name, account_no, payment_ref, entered_by, entered_by_name)
  values (p_request, v_payee, p_bank, v_account, v_ref, auth.uid(), v_name)
  on conflict (request_id) do update
    set payee_name = excluded.payee_name, bank_name = excluded.bank_name, account_no = excluded.account_no,
        payment_ref = excluded.payment_ref, entered_by = excluded.entered_by,
        entered_by_name = excluded.entered_by_name, entered_at = now()
    where p.status = 'ready'
  returning p.id into v_pid;

  insert into public.audit_logs (user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'payee_saved', 'payment', v_pid, jsonb_build_object(
    'request_id', p_request, 'ref_no', r.ref_no, 'payee', v_payee, 'bank', p_bank,
    'account_masked', public.mask_account(v_account),
    'previous_account_masked', public.mask_account(v_pay.account_no)));
end $$;

create or replace function public.create_payment_batch(p_currency text, p_request_ids uuid[])
returns table (batch_id uuid, batch_no text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_ids uuid[];
  v_maker_checker boolean := public.setting_text('payment_maker_checker', 'true') = 'true';
  v_batch uuid := gen_random_uuid();
  v_no text;
  v_total numeric;
  v_count integer;
  v_name text;
  r record;
begin
  if not public.is_finance() then raise exception 'forbidden'; end if;
  if p_request_ids is null or cardinality(p_request_ids) = 0 then raise exception 'empty_batch'; end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(p_request_ids) as t(x);
  if cardinality(v_ids) = 0 then raise exception 'empty_batch'; end if;
  if cardinality(v_ids) > 500 then raise exception 'too_many'; end if;
  if p_currency is null or p_currency not in ('MYR', 'USD', 'SGD', 'EUR', 'GBP') then
    raise exception 'wrong_currency';
  end if;

  perform 1 from public.payments pp where pp.request_id = any (v_ids) order by pp.request_id for update;

  for r in
    select u.x as rid, pr.id as pr_id, pr.status as pr_status, pr.currency as pr_currency,
           p.id as pay_id, p.status as pay_status, p.entered_by as pay_by, p.batch_id as pay_batch
    from unnest(v_ids) as u(x)
    left join public.purchase_requests pr on pr.id = u.x
    left join public.payments p on p.request_id = u.x
  loop
    if r.pr_id is null or r.pr_status <> 'approved' then raise exception 'not_approved'; end if;
    if r.pr_currency <> p_currency then raise exception 'wrong_currency'; end if;
    if r.pay_id is null then raise exception 'details_missing'; end if;
    if r.pay_status <> 'ready' or r.pay_batch is not null then raise exception 'already_batched'; end if;
    if v_maker_checker and r.pay_by = auth.uid() then raise exception 'maker_checker'; end if;
  end loop;

  select sum(pr.amount), count(*) into v_total, v_count
  from public.purchase_requests pr where pr.id = any (v_ids);
  v_name := public.actor_name();
  v_no := 'PB-' || to_char(now() at time zone 'Asia/Kuala_Lumpur', 'YYYY') || '-'
          || lpad(nextval('public.payment_batch_seq')::text, 4, '0');

  insert into public.payment_batches (id, batch_no, currency, row_count, total_amount, created_by, created_by_name)
  values (v_batch, v_no, p_currency, v_count, v_total, auth.uid(), v_name);

  insert into public.payment_batch_lines
    (batch_id, line, request_id, ref_no, title, vendor, requester_name, approver_name, approved_at,
     payee_name, bank_name, account_no, payment_ref, amount, currency, doc_check)
  select v_batch, (row_number() over (order by pr.ref_no))::integer, pr.id, pr.ref_no, pr.title, pr.vendor,
         pr.requester_name, a.approver_name, a.created_at,
         p.payee_name, p.bank_name, p.account_no, p.payment_ref, pr.amount, pr.currency,
         public.request_doc_check(pr.id)
  from public.purchase_requests pr
  join public.payments p on p.request_id = pr.id
  left join public.approvals a on a.request_id = pr.id
  where pr.id = any (v_ids);

  update public.payments pp set status = 'exported', batch_id = v_batch where pp.request_id = any (v_ids);

  insert into public.audit_logs (user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'batch_created', 'payment_batch', v_batch, jsonb_build_object(
    'batch_no', v_no, 'rows', v_count, 'total', v_total, 'currency', p_currency));

  return query select v_batch, v_no;
end $$;

create or replace function public.list_payment_batches()
returns table (id uuid, batch_no text, currency text, row_count integer, total_amount numeric,
               created_by_name text, created_at timestamptz, status text, paid_at timestamptz,
               void_reason text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_finance() then raise exception 'forbidden'; end if;
  return query
    select b.id, b.batch_no, b.currency, b.row_count, b.total_amount, b.created_by_name, b.created_at,
           b.status, b.paid_at, b.void_reason
    from public.payment_batches b
    order by b.created_at desc;
end $$;

create or replace function public.get_payment_batch(p_batch uuid, p_log_download boolean default false)
returns table (line integer, request_id uuid, ref_no text, title text, vendor text, requester_name text,
               approver_name text, approved_at timestamptz, payee_name text, bank_name text,
               account_no text, payment_ref text, amount numeric, currency text, doc_check text,
               batch_no text, batch_status text, batch_created_at timestamptz, created_by_name text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  b public.payment_batches%rowtype;
begin
  if not public.is_finance() then raise exception 'forbidden'; end if;
  select * into b from public.payment_batches pb where pb.id = p_batch;
  if not found then raise exception 'not_found'; end if;
  if p_log_download then
    insert into public.audit_logs (user_id, action, entity_type, entity_id, details)
    values (auth.uid(), 'batch_download', 'payment_batch', p_batch, jsonb_build_object('batch_no', b.batch_no));
  end if;
  return query
    select l.line, l.request_id, l.ref_no, l.title, l.vendor, l.requester_name, l.approver_name, l.approved_at,
           l.payee_name, l.bank_name, l.account_no, l.payment_ref, l.amount, l.currency, l.doc_check,
           b.batch_no, b.status, b.created_at, b.created_by_name
    from public.payment_batch_lines l
    where l.batch_id = p_batch
    order by l.line;
end $$;

create or replace function public.mark_batch_paid(p_batch uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  b public.payment_batches%rowtype;
begin
  if not public.is_finance() then raise exception 'forbidden'; end if;
  select * into b from public.payment_batches pb where pb.id = p_batch for update;
  if not found then raise exception 'not_found'; end if;
  if b.status <> 'exported' then raise exception 'wrong_status'; end if;
  update public.payment_batches set status = 'paid', paid_at = now(), paid_by = auth.uid() where id = p_batch;
  update public.payments set status = 'paid', paid_at = now() where batch_id = p_batch;
  insert into public.audit_logs (user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'batch_paid', 'payment_batch', p_batch, jsonb_build_object('batch_no', b.batch_no));
end $$;

create or replace function public.void_payment_batch(p_batch uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  b public.payment_batches%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_finance() then raise exception 'forbidden'; end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then raise exception 'invalid_reason'; end if;
  select * into b from public.payment_batches pb where pb.id = p_batch for update;
  if not found then raise exception 'not_found'; end if;
  if b.status <> 'exported' then raise exception 'wrong_status'; end if;
  update public.payment_batches
  set status = 'void', void_reason = v_reason, voided_at = now(), voided_by = auth.uid()
  where id = p_batch;
  update public.payments set status = 'ready', batch_id = null where batch_id = p_batch and status = 'exported';
  insert into public.audit_logs (user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'batch_void', 'payment_batch', p_batch, jsonb_build_object(
    'batch_no', b.batch_no, 'reason', v_reason));
end $$;

create or replace function public.request_payment_status(p_request uuid)
returns table (status text, batch_no text, paid_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'forbidden'; end if;
  return query
    select p.status, b.batch_no, p.paid_at
    from public.purchase_requests pr
    join public.payments p on p.request_id = pr.id
    left join public.payment_batches b on b.id = p.batch_id
    where pr.id = p_request
      and (pr.user_id = auth.uid() or public.is_approver() or public.is_finance());
end $$;

-- 7. Function privileges ------------------------------------------------------------------------------------
revoke all on function
  public.is_finance(), public.record_attachment_check(text, uuid, text, numeric[], numeric[], numeric, text, boolean, text),
  public.request_doc_check(uuid), public.is_valid_bank(text), public.mask_account(text), public.actor_name(),
  public.finance_payment_queue(text), public.save_payee_details(uuid, text, text, text, text),
  public.create_payment_batch(text, uuid[]), public.list_payment_batches(),
  public.get_payment_batch(uuid, boolean), public.mark_batch_paid(uuid),
  public.void_payment_batch(uuid, text), public.request_payment_status(uuid),
  public.set_user_role(uuid, text, numeric)
  from public, anon;
grant execute on function
  public.is_finance(), public.record_attachment_check(text, uuid, text, numeric[], numeric[], numeric, text, boolean, text),
  public.finance_payment_queue(text), public.save_payee_details(uuid, text, text, text, text),
  public.create_payment_batch(text, uuid[]), public.list_payment_batches(),
  public.get_payment_batch(uuid, boolean), public.mark_batch_paid(uuid),
  public.void_payment_batch(uuid, text), public.request_payment_status(uuid),
  public.set_user_role(uuid, text, numeric)
  to authenticated;
-- policies and definer functions call these helpers on behalf of the caller
grant execute on function public.mask_account(text), public.is_valid_bank(text) to authenticated;
revoke all on function public.pr_before_insert(), public.pr_after_insert(), public.pr_guard() from public, anon, authenticated;

-- 8. Self-test. Any failed check raises an error, which rolls back this whole script. ----------------------------------
do $selftest$
declare
  ua uuid := gen_random_uuid();   -- requester
  ub uuid := gen_random_uuid();   -- requester
  uc uuid := gen_random_uuid();   -- approver
  ud uuid := gen_random_uuid();   -- admin
  uf1 uuid := gen_random_uuid();  -- finance
  uf2 uuid := gen_random_uuid();  -- finance
  ra uuid := gen_random_uuid();
  rb uuid := gen_random_uuid();
  rfx uuid := gen_random_uuid();
  att uuid := gen_random_uuid();
  batch uuid; batch2 uuid; bno text; q record; n int; ok boolean; t text; old_hash text;
begin
  begin
    insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
      (ua, 'ta@selangorproperties.com.my', '{}', '{"full_name":"Test A"}'),
      (ub, 'tb@selangorproperties.com.my', '{}', '{"full_name":"Test B"}'),
      (uc, 'tc@selangorproperties.com.my', '{"role":"approver"}', '{"full_name":"Test C"}'),
      (ud, 'td@selangorproperties.com.my', '{"role":"admin"}', '{"full_name":"Test D"}'),
      (uf1, 'tf1@selangorproperties.com.my', '{"role":"finance"}', '{"full_name":"Fin One"}'),
      (uf2, 'tf2@selangorproperties.com.my', '{"role":"finance"}', '{"full_name":"Fin Two"}');
    -- test with a known secret (the real hash is restored by the rollback)
    update public.app_settings set value = encode(sha256(convert_to('selftest-secret', 'UTF8')), 'hex')
      where key = 'ocr_secret_sha256';

    -- ===== requester A: request + reference + attachment
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.purchase_requests (id, title, description, amount, vendor) values (ra, 'Doc test', 'x', 1520, 'ACME');
    select ref_no into t from public.purchase_requests where id = ra;
    if t is null or t !~ '^PR-[0-9]{4}-[0-9]{5}$' then raise exception 'FAIL ref_no not assigned: %', t; end if;
    insert into public.purchase_requests (id, title, description, amount) values (rb, 'Second', 'x', 800);
    ok := false;
    begin update public.purchase_requests set ref_no = 'PR-1' where id = ra;
    exception when insufficient_privilege then ok := true; end;
    if not ok then raise exception 'FAIL ref_no editable by requester'; end if;

    insert into public.request_attachments (id, request_id, user_id, path, filename, content_type, size_bytes)
      values (att, ra, ua, ua || '/' || ra || '/inv.pdf', 'inv.pdf', 'application/pdf', 1000);

    ok := false;
    begin perform public.record_attachment_check('wrong', att, 'mismatch', '{1250}', '{1250}', 1250, 'tesseract', false, null);
    exception when others then ok := sqlerrm like '%invalid_secret%'; end;
    if not ok then raise exception 'FAIL wrong OCR secret accepted'; end if;

    ok := false;
    begin insert into public.attachment_checks (attachment_id, request_id, status, entered_amount, entered_currency)
      values (att, ra, 'verified', 1520, 'MYR');
    exception when insufficient_privilege then ok := true; end;
    if not ok then raise exception 'FAIL requester wrote attachment_checks directly'; end if;

    perform public.record_attachment_check('selftest-secret', att, 'mismatch', '{1250,1000}', '{1250}', 1250, 'tesseract', true, 'rounded up');
    select count(*) into n from public.attachment_checks
      where attachment_id = att and status = 'mismatch' and entered_amount = 1520 and entered_currency = 'MYR'
        and requester_confirmed and requester_note = 'rounded up';
    if n <> 1 then raise exception 'FAIL check not recorded with request amount'; end if;
    -- a recorded result is final (only an 'error' result can be replaced)
    perform public.record_attachment_check('selftest-secret', att, 'verified', '{1520}', '{1520}', 1520, 'tesseract', false, null);
    select count(*) into n from public.attachment_checks where attachment_id = att and status = 'mismatch';
    if n <> 1 then raise exception 'FAIL recorded check was overwritten'; end if;
    reset role;

    -- ===== other requester B cannot record against A's attachment or see its check
    perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
    set local role authenticated;
    ok := false;
    begin perform public.record_attachment_check('selftest-secret', att, 'verified', '{1520}', '{1520}', 1520, 'x', false, null);
    exception when others then ok := sqlerrm like '%forbidden%'; end;
    if not ok then raise exception 'FAIL B recorded a check on A attachment'; end if;
    select count(*) into n from public.attachment_checks where request_id = ra;
    if n <> 0 then raise exception 'FAIL B sees A document check'; end if;
    ok := false;
    begin perform * from public.finance_payment_queue('MYR');
    exception when others then ok := sqlerrm like '%forbidden%'; end;
    if not ok then raise exception 'FAIL requester read the finance queue'; end if;
    reset role;

    -- ===== approver C approves A's request (and cannot touch payments)
    perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform public.decide_request(ra, 'approved', 'ok');
    perform public.decide_request(rb, 'approved', 'ok');
    ok := false;
    begin perform public.save_payee_details(ra, 'ACME SDN BHD', 'Maybank', '1234567890', null);
    exception when others then ok := sqlerrm like '%forbidden%'; end;
    if not ok then raise exception 'FAIL approver saved payee details'; end if;
    ok := false;
    begin perform * from public.get_payment_batch(gen_random_uuid(), false);
    exception when others then ok := sqlerrm like '%forbidden%'; end;
    if not ok then raise exception 'FAIL approver read a payment batch'; end if;
    reset role;

    -- ===== finance cannot approve; finance sees everything it needs
    perform set_config('request.jwt.claims', json_build_object('sub', uf1, 'role', 'authenticated')::text, true);
    set local role authenticated;
    ok := false;
    begin perform public.decide_request(ra, 'approved', 'x');
    exception when others then ok := sqlerrm like '%forbidden%'; end;
    if not ok then raise exception 'FAIL finance could decide a request'; end if;
    select count(*) into n from public.purchase_requests where id = ra;
    if n <> 1 then raise exception 'FAIL finance cannot read requests'; end if;
    select count(*) into n from public.attachment_checks where request_id = ra;
    if n <> 1 then raise exception 'FAIL finance cannot read document checks'; end if;
    ok := false;
    begin perform 1 from public.payments limit 1;
    exception when insufficient_privilege then ok := true; end;
    if not ok then raise exception 'FAIL payments table readable directly'; end if;
    ok := false;
    begin perform 1 from public.payment_batch_lines limit 1;
    exception when insufficient_privilege then ok := true; end;
    if not ok then raise exception 'FAIL batch lines readable directly'; end if;

    select * into q from public.finance_payment_queue('MYR') f where f.request_id = ra;
    if not found or q.payment_status is not null or q.doc_check <> 'mismatch' or q.attachment_count <> 1 then
      raise exception 'FAIL queue row wrong: status %, doc %', q.payment_status, q.doc_check;
    end if;
    select * into q from public.finance_payment_queue('MYR') f where f.request_id = rb;
    if q.doc_check <> 'none' then raise exception 'FAIL doc_check none expected, saw %', q.doc_check; end if;

    ok := false;
    begin perform public.save_payee_details(ra, 'ACME SDN BHD', 'Not A Bank', '1234567890', null);
    exception when others then ok := sqlerrm like '%invalid_bank%'; end;
    if not ok then raise exception 'FAIL bad bank accepted'; end if;
    ok := false;
    begin perform public.save_payee_details(ra, 'ACME SDN BHD', 'Maybank', '12-ab', null);
    exception when others then ok := sqlerrm like '%invalid_account%'; end;
    if not ok then raise exception 'FAIL bad account accepted'; end if;
    ok := false;
    begin perform public.save_payee_details(ra, 'A', 'Maybank', '1234567890', null);
    exception when others then ok := sqlerrm like '%invalid_payee%'; end;
    if not ok then raise exception 'FAIL short payee accepted'; end if;
    ok := false;
    begin perform public.save_payee_details(ra, 'ACME SDN BHD', 'Maybank', '1234567890', 'bad;ref');
    exception when others then ok := sqlerrm like '%invalid_ref%'; end;
    if not ok then raise exception 'FAIL bad ref accepted'; end if;

    perform public.save_payee_details(ra, ' ACME   SDN BHD ', 'Maybank', '1234 567-890', null);
    select * into q from public.finance_payment_queue('MYR') f where f.request_id = ra;
    if q.payment_status <> 'ready' or q.payee_name <> 'ACME SDN BHD' or q.account_masked <> '******7890'
       or q.entered_by_name <> 'Fin One' or q.payment_ref !~ '^PR-' then
      raise exception 'FAIL payee not saved/masked correctly: %, %, %', q.payment_status, q.account_masked, q.payment_ref;
    end if;
    perform public.save_payee_details(rb, 'BETA ENTERPRISE', 'CIMB Bank', '7012345678', 'INV 22/10');

    -- maker-checker: the person who entered the details cannot release the listing
    ok := false;
    begin perform * from public.create_payment_batch('MYR', array[ra]);
    exception when others then ok := sqlerrm like '%maker_checker%'; end;
    if not ok then raise exception 'FAIL maker-checker not enforced'; end if;
    reset role;

    select count(*) into n from public.audit_logs where action = 'payee_saved' and entity_type = 'payment'
      and details ->> 'account_masked' = '******7890' and details::text not like '%1234567890%';
    if n < 1 then raise exception 'FAIL payee audit missing or leaks the account number'; end if;

    -- requester must not see the payment audit rows (they hold payee names)
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from public.audit_logs where entity_type = 'payment';
    if n <> 0 then raise exception 'FAIL requester sees payment audit rows'; end if;
    ok := false;
    begin perform public.save_payee_details(ra, 'X Y', 'Maybank', '1234567890', null);
    exception when others then ok := sqlerrm like '%forbidden%'; end;
    if not ok then raise exception 'FAIL requester saved payee details'; end if;
    reset role;

    -- ===== second finance user releases the listing
    perform set_config('request.jwt.claims', json_build_object('sub', uf2, 'role', 'authenticated')::text, true);
    set local role authenticated;
    ok := false;
    begin perform * from public.create_payment_batch('USD', array[ra]);
    exception when others then ok := sqlerrm like '%wrong_currency%'; end;
    if not ok then raise exception 'FAIL currency mismatch accepted'; end if;
    ok := false;
    begin perform * from public.create_payment_batch('MYR', array[]::uuid[]);
    exception when others then ok := sqlerrm like '%empty_batch%'; end;
    if not ok then raise exception 'FAIL empty batch accepted'; end if;

    select * into q from public.create_payment_batch('MYR', array[ra, rb, ra]);
    batch := q.batch_id; bno := q.batch_no;
    if bno !~ '^PB-[0-9]{4}-[0-9]{4}$' then raise exception 'FAIL batch number %', bno; end if;
    select count(*) into n from public.finance_payment_queue('MYR') f where f.payment_status = 'exported' and f.batch_no = bno;
    if n <> 2 then raise exception 'FAIL payments not marked exported, saw %', n; end if;

    ok := false;
    begin perform * from public.create_payment_batch('MYR', array[ra]);
    exception when others then ok := sqlerrm like '%already_batched%'; end;
    if not ok then raise exception 'FAIL double payment possible'; end if;
    ok := false;
    begin perform public.save_payee_details(ra, 'CHANGED NAME', 'Maybank', '9999999999', null);
    exception when others then ok := sqlerrm like '%wrong_status%'; end;
    if not ok then raise exception 'FAIL payee changed after export'; end if;

    select count(*) into n from public.get_payment_batch(batch, false);
    if n <> 2 then raise exception 'FAIL batch lines %', n; end if;
    select count(*) into n from public.get_payment_batch(batch, false) g
      where g.account_no in ('1234567890', '7012345678') and g.amount in (1520, 800) and g.batch_status = 'exported';
    if n <> 2 then raise exception 'FAIL batch snapshot wrong'; end if;
    select count(*) into n from public.get_payment_batch(batch, false) g where g.request_id = ra and g.doc_check = 'mismatch';
    if n <> 1 then raise exception 'FAIL batch doc_check snapshot'; end if;
    perform * from public.get_payment_batch(batch, true);
    select count(*) into n from public.audit_logs where action = 'batch_download' and entity_id = batch;
    if n <> 1 then raise exception 'FAIL download not audited'; end if;
    reset role;

    -- ===== mark paid by finance; requester sees status without bank details
    perform set_config('request.jwt.claims', json_build_object('sub', uf1, 'role', 'authenticated')::text, true);
    set local role authenticated;
    ok := false;
    begin perform public.void_payment_batch(batch, 'x');
    exception when others then ok := sqlerrm like '%invalid_reason%'; end;
    if not ok then raise exception 'FAIL short void reason accepted'; end if;
    perform public.mark_batch_paid(batch);
    ok := false;
    begin perform public.void_payment_batch(batch, 'paid by mistake?');
    exception when others then ok := sqlerrm like '%wrong_status%'; end;
    if not ok then raise exception 'FAIL paid batch could be voided'; end if;
    ok := false;
    begin perform public.mark_batch_paid(batch);
    exception when others then ok := sqlerrm like '%wrong_status%'; end;
    if not ok then raise exception 'FAIL batch paid twice'; end if;
    select count(*) into n from public.list_payment_batches() l where l.id = batch and l.status = 'paid' and l.row_count = 2 and l.total_amount = 2320;
    if n <> 1 then raise exception 'FAIL batch list/total wrong'; end if;
    reset role;

    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from public.request_payment_status(ra) s where s.status = 'paid' and s.batch_no = bno and s.paid_at is not null;
    if n <> 1 then raise exception 'FAIL requester cannot see payment status'; end if;
    reset role;
    perform set_config('request.jwt.claims', json_build_object('sub', ub, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from public.request_payment_status(ra);
    if n <> 0 then raise exception 'FAIL other requester sees payment status'; end if;
    reset role;

    -- ===== void flow with a fresh approved request, and maker-checker switch
    perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into public.purchase_requests (id, title, description, amount) values (rfx, 'Third', 'x', 300);
    reset role;
    perform set_config('request.jwt.claims', json_build_object('sub', uc, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform public.decide_request(rfx, 'approved', 'ok');
    reset role;
    perform set_config('request.jwt.claims', json_build_object('sub', uf1, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform public.save_payee_details(rfx, 'GAMMA TRADING', 'Public Bank', '3123456789', null);
    reset role;
    update public.app_settings set value = 'false' where key = 'payment_maker_checker';
    perform set_config('request.jwt.claims', json_build_object('sub', uf1, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select * into q from public.create_payment_batch('MYR', array[rfx]);
    batch2 := q.batch_id;
    perform public.void_payment_batch(batch2, 'wrong payee, redo');
    select * into q from public.finance_payment_queue('MYR') f where f.request_id = rfx;
    if q.payment_status <> 'ready' or q.batch_no is not null then raise exception 'FAIL void did not free the request'; end if;
    select count(*) into n from public.get_payment_batch(batch2, false) g where g.batch_status = 'void';
    if n <> 1 then raise exception 'FAIL voided batch lost its lines'; end if;
    reset role;
    update public.app_settings set value = 'true' where key = 'payment_maker_checker';

    -- ===== admin can do finance work and set the finance role; hash not readable
    perform set_config('request.jwt.claims', json_build_object('sub', ud, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from public.finance_payment_queue('MYR');
    if n < 3 then raise exception 'FAIL admin cannot read the queue'; end if;
    perform public.set_user_role(ub, 'finance');
    perform public.set_user_role(ub, 'requester');
    ok := false;
    begin perform public.set_user_role(ub, 'superuser');
    exception when others then ok := sqlerrm like '%invalid_role%'; end;
    if not ok then raise exception 'FAIL invalid role accepted'; end if;
    select count(*) into n from public.app_settings where key = 'ocr_secret_sha256';
    if n <> 0 then raise exception 'FAIL secret hash readable by users'; end if;
    reset role;

    -- ===== database-level guards
    ok := false;
    begin update public.purchase_requests set ref_no = 'PR-0' where id = ra;
    exception when others then ok := sqlerrm like '%request_immutable%'; end;
    if not ok then raise exception 'FAIL ref_no changed'; end if;
    ok := false;
    begin delete from public.payment_batch_lines where batch_id = batch;
    exception when others then ok := sqlerrm like '%append_only%'; end;
    if not ok then raise exception 'FAIL batch lines deletable'; end if;

    raise exception 'TESTS_OK';
  exception when others then
    if sqlerrm <> 'TESTS_OK' then raise; end if;
  end;
end $selftest$;

commit;

-- Confirmation (expect: functions 14, tables 5).
select 'functions' as what, count(*)::text as n from pg_proc
  where proname in ('record_attachment_check', 'request_doc_check', 'finance_payment_queue', 'save_payee_details',
                    'create_payment_batch', 'list_payment_batches', 'get_payment_batch', 'mark_batch_paid',
                    'void_payment_batch', 'request_payment_status', 'is_finance', 'is_valid_bank',
                    'mask_account', 'actor_name')
union all select 'tables', count(*)::text from information_schema.tables
  where table_schema = 'public' and table_name in ('attachment_checks', 'payments', 'payment_batches', 'payment_batch_lines', 'request_attachments');
