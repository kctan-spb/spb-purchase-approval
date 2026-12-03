"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db/client";
import { getCurrentUser } from "@/lib/auth";
import { isValidAccount, isValidBank, isValidPaymentRef, normaliseAccount } from "@/lib/banks";
import { isCurrency } from "@/lib/money";
import { paymentErrorMessage } from "@/lib/payment-errors";
import type { FormState } from "@/lib/db/types";

// Bank account numbers pass through here. They are never logged, never put in a URL and never returned to the
// browser (the form state carries only the non-sensitive values).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_ACCESS = "Only Finance and admin users can do this.";

export async function savePayeeDetails(requestId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const payee = String(fd.get("payee") ?? "").replace(/\s+/g, " ").trim();
  const bank = String(fd.get("bank") ?? "");
  const account = normaliseAccount(String(fd.get("account") ?? ""));
  const ref = String(fd.get("ref") ?? "").trim();
  const values = { payee, bank, ref };

  const me = await getCurrentUser();
  if (!me?.isFinance) return { error: NO_ACCESS, values };
  if (!UUID.test(requestId)) return { error: "That request no longer exists. Reload the page.", values };

  const fieldErrors: Record<string, string> = {};
  // eslint-disable-next-line no-control-regex
  if (payee.length < 2 || payee.length > 100 || /[\u0000-\u001f\u007f]/.test(payee))
    fieldErrors.payee = "Enter the payee name as it appears on the bank account (2 to 100 characters).";
  if (!isValidBank(bank)) fieldErrors.bank = "Choose a bank from the list.";
  if (!isValidAccount(account)) fieldErrors.account = "Enter 5 to 20 digits. Spaces and dashes are removed for you.";
  if (ref && !isValidPaymentRef(ref))
    fieldErrors.ref = "Use 1 to 20 characters: letters, digits, spaces, / and - only.";
  if (Object.keys(fieldErrors).length) return { fieldErrors, values };

  const db = await getDb();
  const { error } = await db.rpc("save_payee_details", {
    p_request: requestId,
    p_payee: payee,
    p_bank: bank,
    p_account: account,
    p_ref: ref || null,
  });
  if (error) {
    return { error: paymentErrorMessage(error.message, "Could not save the payee details. Please try again."), values };
  }
  revalidatePath("/payments");
  return { code: "saved", values };
}

export async function createPaymentBatch(_prev: FormState, fd: FormData): Promise<FormState> {
  const currency = String(fd.get("currency") ?? "");
  const ids = Array.from(new Set(fd.getAll("id").map(String)));

  const me = await getCurrentUser();
  if (!me?.isFinance) return { error: NO_ACCESS };
  if (!isCurrency(currency)) return { error: "Choose a valid currency." };
  if (ids.length === 0) return { error: "Select at least one request." };
  if (ids.some((i) => !UUID.test(i))) return { error: "That selection is not valid. Reload the page." };

  const db = await getDb();

  // A document mismatch must be explicitly acknowledged. Checked here (not only in the browser) from fresh data.
  const queue = await db.rpc("finance_payment_queue", { p_currency: currency });
  if (queue.error) return { error: paymentErrorMessage(queue.error.message, "Could not check the selected requests. Please try again.") };
  const mismatch = ((queue.data ?? []) as { request_id: string; doc_check: string }[]).some(
    (r) => ids.includes(r.request_id) && r.doc_check === "mismatch",
  );
  if (mismatch && fd.get("ack") !== "yes")
    return { error: "Tick the box to confirm you have reviewed the document mismatch." };

  const { data, error } = await db.rpc("create_payment_batch", { p_currency: currency, p_request_ids: ids });
  if (error) return { error: paymentErrorMessage(error.message, "Could not create the payment listing. Please try again."), code: error.message.includes("maker_checker") ? "maker_checker" : undefined };
  const row = ((data ?? []) as { batch_id: string; batch_no: string }[])[0];
  if (!row?.batch_id) return { error: "The listing could not be created. Please try again." };

  revalidatePath("/payments");
  revalidatePath("/payments/batches");
  redirect(`/payments/batches/${row.batch_id}`);
}

export async function markBatchPaid(batchId: string, _prev: FormState): Promise<FormState> {
  const me = await getCurrentUser();
  if (!me?.isFinance) return { error: NO_ACCESS };
  if (!UUID.test(batchId)) return { error: "That listing no longer exists." };
  const db = await getDb();
  const { error } = await db.rpc("mark_batch_paid", { p_batch: batchId });
  if (error) return { error: paymentErrorMessage(error.message, "Could not mark the listing as paid. Please try again.") };
  revalidatePath("/payments");
  revalidatePath("/payments/batches");
  revalidatePath(`/payments/batches/${batchId}`);
  return { code: "paid" };
}

export async function voidBatch(batchId: string, _prev: FormState, fd: FormData): Promise<FormState> {
  const reason = String(fd.get("reason") ?? "").replace(/\s+/g, " ").trim();
  const values = { reason };
  const me = await getCurrentUser();
  if (!me?.isFinance) return { error: NO_ACCESS, values };
  if (!UUID.test(batchId)) return { error: "That listing no longer exists.", values };
  if (reason.length < 5) return { fieldErrors: { reason: "Give a reason of at least 5 characters." }, values };
  if (reason.length > 500) return { fieldErrors: { reason: "Keep the reason under 500 characters." }, values };
  const db = await getDb();
  const { error } = await db.rpc("void_payment_batch", { p_batch: batchId, p_reason: reason });
  if (error) return { error: paymentErrorMessage(error.message, "Could not void the listing. Please try again."), values };
  revalidatePath("/payments");
  revalidatePath("/payments/batches");
  revalidatePath(`/payments/batches/${batchId}`);
  return { code: "voided", values };
}
