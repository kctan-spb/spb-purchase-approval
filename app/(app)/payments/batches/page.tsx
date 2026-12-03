import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { formatDate, formatMoney } from "@/lib/format";
import { listBatches } from "@/features/payments/data";
import { BatchChip } from "@/features/payments/components/Chips";

export const dynamic = "force-dynamic";

export default async function BatchesPage() {
  const user = await getCurrentUser();
  if (!user?.isFinance) redirect("/");

  let batches = null;
  try {
    batches = await listBatches();
  } catch {
    batches = null;
  }

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/payments" className="-ml-1 inline-flex min-h-11 items-center px-1 text-sm font-semibold text-brand-700 hover:underline">
        ← Payments
      </Link>
      <h1 className="page-title mt-1 mb-4">Payment listings</h1>

      {batches === null ? (
        <div role="alert" className="card border-brand-300 bg-brand-50 p-4 text-sm text-brand-800">
          Could not load the listings. Please reload the page.
        </div>
      ) : batches.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line bg-panel p-8 text-center text-muted shadow-sm">
          No payment listings yet. Create one from the Payments page.
        </p>
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
          {batches.map((b) => (
            <li key={b.id}>
              <Link
                href={`/payments/batches/${b.id}`}
                className="card block p-4 transition hover:border-brand-300 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <h2 className="text-lg font-semibold text-ink">{b.batch_no}</h2>
                  <BatchChip status={b.status} />
                </div>
                <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                  {formatMoney(b.total_amount, b.currency)}
                  <span className="ml-2 text-sm font-normal text-muted">
                    {b.row_count} payment{b.row_count === 1 ? "" : "s"}
                  </span>
                </p>
                <p className="mt-1 text-xs text-muted">
                  Created by {b.created_by_name} on {formatDate(b.created_at)}
                  {b.status === "paid" && b.paid_at ? ` · paid ${formatDate(b.paid_at)}` : ""}
                </p>
                {b.status === "void" && b.void_reason && (
                  <p className="mt-1 text-sm break-words text-muted">Voided: {b.void_reason}</p>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
