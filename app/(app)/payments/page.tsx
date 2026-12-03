import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { CURRENCIES, isCurrency } from "@/lib/money";
import { listQueue } from "@/features/payments/data";
import { PaymentQueue } from "@/features/payments/components/PaymentQueue";

export const dynamic = "force-dynamic";

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ currency?: string }> }) {
  const user = await getCurrentUser();
  if (!user?.isFinance) redirect("/");

  const sp = await searchParams;
  const currency = sp.currency && isCurrency(sp.currency) ? sp.currency : "MYR";

  let rows = null;
  try {
    rows = await listQueue(currency);
  } catch {
    rows = null;
  }

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h1 className="page-title">Payments</h1>
        <Link href="/payments/batches" className="btn-secondary px-4">
          Payment listings
        </Link>
      </div>
      <p className="mb-4 text-sm text-muted">
        Approved requests waiting to be paid. Enter the payee&apos;s bank details, select the requests that are ready,
        then create a payment listing to download for the bank. A different Finance user must create the listing from
        details you entered.
      </p>

      <form method="get" className="mb-5 flex flex-wrap items-center gap-2">
        <label htmlFor="currency" className="text-sm font-semibold text-ink">
          Currency
        </label>
        <select id="currency" name="currency" defaultValue={currency} className="field w-auto">
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button className="btn-secondary px-4">Show</button>
      </form>

      {rows === null ? (
        <div role="alert" className="card border-brand-300 bg-brand-50 p-4 text-sm text-brand-800">
          Could not load the payment queue. Please reload the page. If it keeps happening, contact the system
          administrator.
        </div>
      ) : (
        // Re-mount when the currency changes so selections never leak across currencies.
        <PaymentQueue key={currency} rows={rows} currency={currency} />
      )}
    </div>
  );
}
