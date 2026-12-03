"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { savePayeeDetails } from "@/features/payments/actions";
import { BANKS } from "@/lib/banks";
import type { FormState } from "@/lib/db/types";

export function PayeeForm({
  requestId,
  refNo,
  initial,
  hasDetails,
}: {
  requestId: string;
  refNo: string | null;
  initial: { payee: string; bank: string; ref: string };
  hasDetails: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(savePayeeDetails.bind(null, requestId), {});
  const uid = useId();
  const [payee, setPayee] = useState(initial.payee);
  const [bank, setBank] = useState(initial.bank);
  const [account, setAccount] = useState("");
  const [ref, setRef] = useState(initial.ref);
  const fe = state.fieldErrors ?? {};
  const digits = account.replace(/[\s-]/g, "").length;

  // After a successful save the account number is cleared from the screen (it is never shown back in full).
  useEffect(() => {
    if (state.code === "saved") setAccount("");
  }, [state]);

  const err = (k: string) => fe[k] && (
    <p id={`${uid}-${k}-err`} role="alert" className="mt-1 text-sm text-brand-700">
      {fe[k]}
    </p>
  );

  return (
    <form action={action} noValidate className="mt-3 grid gap-3 rounded-xl border border-line bg-sunken/50 p-3 sm:grid-cols-2">
      <p className="text-sm text-muted sm:col-span-2">
        {hasDetails
          ? "Saving new details replaces the ones above. The account number is never shown back in full: type it again to change it."
          : "Enter the payee's bank details exactly as shown on the invoice or bank letter."}
      </p>

      <div className="sm:col-span-2">
        <label htmlFor={`${uid}-payee`} className="block text-sm font-semibold text-ink">
          Payee name
        </label>
        <input
          id={`${uid}-payee`}
          name="payee"
          value={payee}
          onChange={(e) => setPayee(e.target.value)}
          maxLength={100}
          autoComplete="off"
          aria-invalid={!!fe.payee}
          aria-describedby={fe.payee ? `${uid}-payee-err` : undefined}
          className="field mt-1"
        />
        {err("payee")}
      </div>

      <div>
        <label htmlFor={`${uid}-bank`} className="block text-sm font-semibold text-ink">
          Bank
        </label>
        <select
          id={`${uid}-bank`}
          name="bank"
          value={bank}
          onChange={(e) => setBank(e.target.value)}
          aria-invalid={!!fe.bank}
          aria-describedby={fe.bank ? `${uid}-bank-err` : undefined}
          className="field mt-1"
        >
          <option value="">Choose a bank</option>
          {BANKS.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        {err("bank")}
      </div>

      <div>
        <label htmlFor={`${uid}-account`} className="block text-sm font-semibold text-ink">
          Account number
        </label>
        <input
          id={`${uid}-account`}
          name="account"
          value={account}
          onChange={(e) => setAccount(e.target.value.replace(/[^\d\s-]/g, ""))}
          inputMode="numeric"
          autoComplete="off"
          maxLength={30}
          spellCheck={false}
          aria-invalid={!!fe.account}
          aria-describedby={`${uid}-account-hint${fe.account ? ` ${uid}-account-err` : ""}`}
          className="field mt-1 tabular-nums"
        />
        <p id={`${uid}-account-hint`} className="mt-1 text-xs text-muted">
          Digits only, 5 to 20 digits (now {digits}). Spaces and dashes are removed. Do not add the bank name or letters.
        </p>
        {err("account")}
      </div>

      <div className="sm:col-span-2">
        <label htmlFor={`${uid}-ref`} className="block text-sm font-semibold text-ink">
          Payment reference <span className="font-normal text-muted">(optional)</span>
        </label>
        <input
          id={`${uid}-ref`}
          name="ref"
          value={ref}
          onChange={(e) => setRef(e.target.value)}
          maxLength={20}
          autoComplete="off"
          placeholder={refNo ?? ""}
          aria-invalid={!!fe.ref}
          aria-describedby={`${uid}-ref-hint${fe.ref ? ` ${uid}-ref-err` : ""}`}
          className="field mt-1"
        />
        <p id={`${uid}-ref-hint`} className="mt-1 text-xs text-muted">
          Shown on the payee&apos;s bank statement. Up to 20 letters, digits, spaces, / or -. Left blank it uses{" "}
          {refNo ?? "the reference number"}.
        </p>
        {err("ref")}
      </div>

      {state.error && (
        <p role="alert" className="rounded-xl border border-brand-300 bg-brand-50 p-3 text-sm text-brand-800 sm:col-span-2">
          {state.error}
        </p>
      )}
      {state.code === "saved" && (
        <p role="status" className="text-sm font-semibold text-emerald-800 sm:col-span-2">
          Saved. The details above now show the new bank account (last 4 digits).
        </p>
      )}
      <div className="sm:col-span-2">
        <button disabled={pending} className="btn-primary w-full px-4 sm:w-auto">
          {pending ? "Saving..." : hasDetails ? "Replace payee details" : "Save payee details"}
        </button>
      </div>
    </form>
  );
}
