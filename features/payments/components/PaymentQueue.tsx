"use client";

import Link from "next/link";
import { useActionState, useId, useMemo, useState } from "react";
import { createPaymentBatch } from "@/features/payments/actions";
import { DocCheckChip, MISMATCH_EXPLANATION, PaymentChip } from "@/features/payments/components/Chips";
import { PayeeForm } from "@/features/payments/components/PayeeForm";
import { formatCents, toCents } from "@/lib/bank-listing";
import { formatDate, formatMoney } from "@/lib/format";
import type { QueueRow } from "@/features/payments/data";
import type { FormState } from "@/lib/db/types";

export function PaymentQueue({ rows, currency }: { rows: QueueRow[]; currency: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createPaymentBatch, {});
  const uid = useId();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [ack, setAck] = useState(false);

  const ready = useMemo(() => rows.filter((r) => r.payment_status === "ready"), [rows]);
  // Only rows that still exist and are still ready can stay selected after a refresh.
  const chosen = ready.filter((r) => selected.has(r.request_id));
  const totalCents = chosen.reduce((t, r) => t + toCents(r.amount), 0);
  const hasMismatch = chosen.some((r) => r.doc_check === "mismatch");

  function toggle(id: string, on: boolean) {
    setConfirming(false);
    setAck(false);
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  function toggleAll(on: boolean) {
    setConfirming(false);
    setAck(false);
    setSelected(on ? new Set(ready.map((r) => r.request_id)) : new Set());
  }

  if (rows.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-line bg-panel p-8 text-center text-muted shadow-sm">
        No approved {currency} requests yet.
      </p>
    );
  }

  return (
    <div>
      {ready.length > 0 && (
        <label className="mb-3 flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
          <input
            type="checkbox"
            className="h-5 w-5 accent-brand-600"
            checked={chosen.length === ready.length}
            onChange={(e) => toggleAll(e.target.checked)}
          />
          Select all {ready.length} ready for listing
        </label>
      )}

      <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {rows.map((r) => {
          const status = r.payment_status;
          const hasDetails = status !== null;
          const editable = status === null || status === "ready";
          const isReady = status === "ready";
          const cid = `${uid}-${r.request_id}`;
          return (
            <li key={r.request_id} className="card p-4">
              <div className="flex items-start gap-3">
                {isReady ? (
                  <input
                    id={cid}
                    type="checkbox"
                    className="mt-1 h-5 w-5 shrink-0 accent-brand-600"
                    checked={selected.has(r.request_id)}
                    onChange={(e) => toggle(r.request_id, e.target.checked)}
                    aria-label={`Select ${r.ref_no ?? r.title} for the payment listing`}
                  />
                ) : (
                  <span aria-hidden="true" className="mt-1 h-5 w-5 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold tracking-wide text-gold uppercase">
                        Reference {r.ref_no ?? "—"}
                      </p>
                      <h3 className="text-lg leading-snug font-semibold break-words text-ink">
                        <Link href={`/requests/${r.request_id}`} className="hover:underline">
                          {r.title}
                        </Link>
                      </h3>
                    </div>
                    <span className="text-lg font-semibold whitespace-nowrap tabular-nums text-ink">
                      {formatMoney(r.amount, r.currency)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm break-words text-muted">
                    {r.vendor || "No vendor"} · approved by {r.approver_name ?? "—"}
                    {r.approved_at ? ` on ${formatDate(r.approved_at)}` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <PaymentChip
                      status={status}
                      label={status === "exported" && r.batch_no ? `In listing ${r.batch_no}` : undefined}
                    />
                    <DocCheckChip value={r.doc_check} />
                  </div>
                  {r.doc_check === "mismatch" && (
                    <p role="note" className="mt-2 rounded-xl border border-brand-300 bg-amber-50 p-3 text-sm text-brand-800">
                      {MISMATCH_EXPLANATION}
                    </p>
                  )}
                  {hasDetails && (
                    <p className="mt-2 text-sm break-words text-ink">
                      <span className="font-semibold">{r.payee_name}</span> · {r.bank_name} · {r.account_masked} · ref{" "}
                      {r.payment_ref}
                      <span className="block text-xs text-muted">Details entered by {r.entered_by_name ?? "—"}</span>
                    </p>
                  )}
                  {editable && (
                    <details open={!hasDetails} className="mt-2">
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-brand-700 hover:underline">
                        {hasDetails ? "Change payee details" : "Payee details"}
                      </summary>
                      <PayeeForm
                        requestId={r.request_id}
                        refNo={r.ref_no}
                        hasDetails={hasDetails}
                        initial={{
                          payee: r.payee_name ?? "",
                          bank: r.bank_name ?? "",
                          ref: r.payment_ref && r.payment_ref !== r.ref_no ? r.payment_ref : "",
                        }}
                      />
                    </details>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="sticky bottom-0 z-10 mt-4 -mx-4 border-t border-line bg-panel/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
        {state.error && (
          <p role="alert" className="mb-3 rounded-xl border border-brand-300 bg-brand-50 p-3 text-sm text-brand-800">
            {state.error}
          </p>
        )}
        {confirming && chosen.length > 0 ? (
          <form action={action} className="grid gap-3">
            <input type="hidden" name="currency" value={currency} />
            {chosen.map((r) => (
              <input key={r.request_id} type="hidden" name="id" value={r.request_id} />
            ))}
            <div role="alertdialog" aria-labelledby={`${uid}-confirm`} className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <p id={`${uid}-confirm`} className="font-semibold">
                Create a listing of {chosen.length} payment{chosen.length === 1 ? "" : "s"} totalling{" "}
                {formatMoney(totalCents / 100, currency)}?
              </p>
              <p className="mt-1">
                Control total {currency} {formatCents(totalCents)}. The selected requests are locked into the listing
                until it is paid or voided. Another Finance user may be needed to create it if you entered the payee
                details.
              </p>
            </div>
            {hasMismatch && (
              <label className="flex items-start gap-3 text-sm font-semibold text-brand-800">
                <input
                  type="checkbox"
                  name="ack"
                  value="yes"
                  checked={ack}
                  onChange={(e) => setAck(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600"
                />
                I have reviewed the document mismatch
              </label>
            )}
            <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
              <button disabled={pending || (hasMismatch && !ack)} className="btn-primary px-4">
                {pending ? "Creating..." : "Confirm and create listing"}
              </button>
              <button type="button" disabled={pending} onClick={() => setConfirming(false)} className="btn-secondary px-4">
                Cancel
              </button>
            </div>
            {hasMismatch && !ack && (
              <p className="text-xs text-muted">Tick the box above to enable the button: a selected request has a document mismatch.</p>
            )}
          </form>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-ink" aria-live="polite">
              {chosen.length === 0
                ? ready.length === 0
                  ? "Nothing is ready yet: enter payee details on a request first."
                  : "Select at least one ready request to create a listing."
                : `${chosen.length} selected · ${formatMoney(totalCents / 100, currency)}`}
            </p>
            <button
              type="button"
              disabled={chosen.length === 0}
              onClick={() => setConfirming(true)}
              className="btn-primary px-4"
            >
              Create payment listing
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
