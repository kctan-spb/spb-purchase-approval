import { getDb } from "@/lib/db/client";
import type { BatchLine } from "@/lib/bank-listing";

// All payment data is read through Finance-only database functions (migration 0008). The payments and batch
// tables are not readable directly. Full bank account numbers are returned ONLY by get_payment_batch().

export type QueueRow = {
  request_id: string;
  ref_no: string | null;
  title: string;
  vendor: string | null;
  amount: number;
  currency: string;
  amount_myr: number | null;
  requester_name: string | null;
  approved_at: string | null;
  approver_name: string | null;
  doc_check: string;
  attachment_count: number;
  payment_id: string | null;
  /** null = no payee details yet. */
  payment_status: "ready" | "exported" | "paid" | null;
  payee_name: string | null;
  bank_name: string | null;
  /** Already masked by the database (last 4 digits). */
  account_masked: string | null;
  payment_ref: string | null;
  entered_by_name: string | null;
  batch_no: string | null;
};

export async function listQueue(currency: string): Promise<QueueRow[]> {
  const db = await getDb();
  const { data, error } = await db.rpc("finance_payment_queue", { p_currency: currency });
  if (error) throw new Error(error.message);
  return ((data ?? []) as QueueRow[]).map((r) => ({
    ...r,
    amount: Number(r.amount),
    amount_myr: r.amount_myr === null || r.amount_myr === undefined ? null : Number(r.amount_myr),
    attachment_count: Number(r.attachment_count ?? 0),
  }));
}

/** Approved MYR requests that still need payee details or a payment listing. 0 on any error (it is only a badge). */
export async function countPaymentsToDo(): Promise<number> {
  try {
    const rows = await listQueue("MYR");
    return rows.filter((r) => r.payment_status === null || r.payment_status === "ready").length;
  } catch {
    return 0;
  }
}

export type BatchSummary = {
  id: string;
  batch_no: string;
  currency: string;
  row_count: number;
  total_amount: number;
  created_by_name: string;
  created_at: string;
  status: "exported" | "paid" | "void";
  paid_at: string | null;
  void_reason: string | null;
};

export async function listBatches(): Promise<BatchSummary[]> {
  const db = await getDb();
  const { data, error } = await db.rpc("list_payment_batches");
  if (error) throw new Error(error.message);
  return ((data ?? []) as BatchSummary[]).map((b) => ({
    ...b,
    row_count: Number(b.row_count),
    total_amount: Number(b.total_amount),
  }));
}

export type BatchDetail = {
  batch_no: string;
  batch_status: "exported" | "paid" | "void";
  batch_created_at: string;
  created_by_name: string;
  currency: string;
  lines: BatchLine[];
};

/** Reads a batch WITHOUT recording a download. Returns null when it does not exist. Throws on other errors. */
export async function getBatch(id: string): Promise<BatchDetail | null> {
  const db = await getDb();
  const { data, error } = await db.rpc("get_payment_batch", { p_batch: id, p_log_download: false });
  if (error) {
    if (error.message.includes("not_found") || error.code === "22P02") return null;
    throw new Error(error.message);
  }
  const rows = (data ?? []) as (BatchLine & {
    batch_no: string;
    batch_status: BatchDetail["batch_status"];
    batch_created_at: string;
    created_by_name: string;
  })[];
  if (rows.length === 0) return null;
  return {
    batch_no: rows[0].batch_no,
    batch_status: rows[0].batch_status,
    batch_created_at: rows[0].batch_created_at,
    created_by_name: rows[0].created_by_name,
    currency: rows[0].currency,
    lines: rows.map((r) => ({ ...r, amount: Number(r.amount) })),
  };
}

export type RequestPayment = { status: "ready" | "exported" | "paid"; batch_no: string | null; paid_at: string | null };

/** Payment status of one request (never includes bank details). null = no payee details entered yet. */
export async function getRequestPayment(requestId: string): Promise<RequestPayment | null> {
  const db = await getDb();
  const { data, error } = await db.rpc("request_payment_status", { p_request: requestId });
  if (error) throw new Error(error.message);
  const row = ((data ?? []) as RequestPayment[])[0];
  return row ?? null;
}
