import { getRequestPayment } from "@/features/payments/data";
import { PaymentChip } from "@/features/payments/components/Chips";
import { formatDate } from "@/lib/format";

/**
 * Reference number plus a small "Payment" status block for the request detail page.
 * Uses request_payment_status(), which never includes bank details.
 */
export async function PaymentStatus({
  requestId,
  refNo,
  requestStatus,
}: {
  requestId: string;
  refNo: string | null;
  requestStatus: string;
}) {
  let payment: Awaited<ReturnType<typeof getRequestPayment>> = null;
  let failed = false;
  if (requestStatus === "approved") {
    try {
      payment = await getRequestPayment(requestId);
    } catch {
      failed = true;
    }
  }

  let note: string;
  if (failed) note = "The payment status could not be loaded. Reload the page to try again.";
  else if (!payment) note = "Approved. Finance has not entered the payee's bank details yet.";
  else if (payment.status === "ready") note = "Payee details entered. Waiting to be put into a payment listing.";
  else if (payment.status === "exported") note = `Included in payment listing ${payment.batch_no ?? ""}. Waiting for the bank payment.`;
  else note = `Paid${payment.paid_at ? ` on ${formatDate(payment.paid_at)}` : ""}${payment.batch_no ? ` (listing ${payment.batch_no})` : ""}.`;

  return (
    <section className="card mt-4 grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 sm:p-5" aria-label="Reference and payment">
      <div className="min-w-0">
        <p className="eyebrow">Reference</p>
        <p className="mt-0.5 text-lg font-semibold break-words text-ink">{refNo ?? "—"}</p>
      </div>
      {requestStatus === "approved" && (
        <div className="min-w-0">
          <p className="eyebrow">Payment</p>
          <div className="mt-1">
            {!failed && <PaymentChip status={payment?.status ?? null} />}
            <p className="mt-1 text-sm text-muted">{note}</p>
          </div>
        </div>
      )}
    </section>
  );
}
