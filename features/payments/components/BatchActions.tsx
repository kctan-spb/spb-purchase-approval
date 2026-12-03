"use client";

import { useActionState, useId, useState } from "react";
import { markBatchPaid, voidBatch } from "@/features/payments/actions";
import type { FormState } from "@/lib/db/types";

export function BatchActions({
  batchId,
  status,
  batchNo,
  totalLabel,
  count,
}: {
  batchId: string;
  status: "exported" | "paid" | "void";
  batchNo: string;
  totalLabel: string;
  count: number;
}) {
  const [paidState, payAction, paying] = useActionState<FormState, FormData>(markBatchPaid.bind(null, batchId), {});
  const [voidState, voidAction, voiding] = useActionState<FormState, FormData>(voidBatch.bind(null, batchId), {});
  const uid = useId();
  const [confirmPay, setConfirmPay] = useState(false);
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [reason, setReason] = useState("");

  if (status !== "exported") {
    return (
      <p role="status" className="mt-5 text-sm text-muted">
        {status === "paid"
          ? "This listing is marked as paid. Nothing more can be changed."
          : "This listing was voided. Its requests are back in the Payments queue."}
      </p>
    );
  }

  const reasonErr = voidState.fieldErrors?.reason;

  return (
    <section className="mt-6 grid gap-4 lg:grid-cols-2" aria-label="Finish this listing">
      <div className="card p-4">
        <h2 className="text-lg font-semibold text-ink">Mark as paid</h2>
        <p className="mt-1 text-sm text-muted">
          Do this after the bank has released the payments. It marks all {count} payment{count === 1 ? "" : "s"} as paid and
          cannot be undone.
        </p>
        {paidState.error && (
          <p role="alert" className="mt-2 text-sm text-brand-700">
            {paidState.error}
          </p>
        )}
        {confirmPay ? (
          <form action={payAction} className="mt-3 grid gap-3">
            <p role="alertdialog" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              Confirm that {batchNo} ({totalLabel}, {count} payment{count === 1 ? "" : "s"}) has been paid by the bank.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
              <button disabled={paying} className="btn-primary px-4">
                {paying ? "Saving..." : "Confirm paid"}
              </button>
              <button type="button" disabled={paying} onClick={() => setConfirmPay(false)} className="btn-secondary px-4">
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button type="button" onClick={() => setConfirmPay(true)} className="btn-primary mt-3 px-4">
            Mark as paid
          </button>
        )}
      </div>

      <div className="card p-4">
        <h2 className="text-lg font-semibold text-ink">Void listing</h2>
        <p className="mt-1 text-sm text-muted">
          Use this if the file was wrong or the bank rejected it. The requests return to the Payments queue so they can be
          listed again. Voiding cannot be undone.
        </p>
        {voidState.error && (
          <p role="alert" className="mt-2 text-sm text-brand-700">
            {voidState.error}
          </p>
        )}
        {confirmVoid ? (
          <form action={voidAction} className="mt-3 grid gap-3">
            <div>
              <label htmlFor={`${uid}-reason`} className="block text-sm font-semibold text-ink">
                Reason <span className="font-normal text-muted">(at least 5 characters)</span>
              </label>
              <textarea
                id={`${uid}-reason`}
                name="reason"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                aria-invalid={!!reasonErr}
                aria-describedby={reasonErr ? `${uid}-reason-err` : undefined}
                className="field mt-1"
              />
              {reasonErr && (
                <p id={`${uid}-reason-err`} role="alert" className="mt-1 text-sm text-brand-700">
                  {reasonErr}
                </p>
              )}
            </div>
            <p role="alertdialog" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              Void {batchNo}? Its {count} request{count === 1 ? "" : "s"} become available for a new listing.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
              <button disabled={voiding || reason.trim().length < 5} className="btn-danger px-4">
                {voiding ? "Voiding..." : "Confirm void"}
              </button>
              <button type="button" disabled={voiding} onClick={() => setConfirmVoid(false)} className="btn-secondary px-4">
                Cancel
              </button>
            </div>
            {reason.trim().length < 5 && <p className="text-xs text-muted">Enter a reason to enable the button.</p>}
          </form>
        ) : (
          <button type="button" onClick={() => setConfirmVoid(true)} className="btn-danger mt-3 px-4">
            Void listing
          </button>
        )}
      </div>
    </section>
  );
}
