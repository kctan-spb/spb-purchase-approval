import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { maskAccount } from "@/lib/banks";
import { formatCents, sumCents } from "@/lib/bank-listing";
import { formatDate, formatMoney } from "@/lib/format";
import { getBatch } from "@/features/payments/data";
import { BatchActions } from "@/features/payments/components/BatchActions";
import { BatchChip, DocCheckChip } from "@/features/payments/components/Chips";

export const dynamic = "force-dynamic";

export default async function BatchPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user?.isFinance) redirect("/");
  const { id } = await params;

  let batch;
  try {
    batch = await getBatch(id);
  } catch {
    return (
      <div className="mx-auto max-w-4xl">
        <div role="alert" className="card border-brand-300 bg-brand-50 p-4 text-sm text-brand-800">
          Could not load this listing. Please reload the page.
        </div>
      </div>
    );
  }
  if (!batch) notFound();

  const totalCents = sumCents(batch.lines);
  const mismatches = batch.lines.filter((l) => l.doc_check === "mismatch").length;
  const base = `/api/payments/batches/${id}/file`;
  const downloadable = batch.batch_status !== "void";

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/payments/batches" className="-ml-1 inline-flex min-h-11 items-center px-1 text-sm font-semibold text-brand-700 hover:underline">
        ← Payment listings
      </Link>

      <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
        <h1 className="page-title">{batch.batch_no}</h1>
        <BatchChip status={batch.batch_status} />
      </div>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{formatMoney(totalCents / 100, batch.currency)}</p>

      <dl className="card mt-4 grid grid-cols-2 gap-4 p-4 sm:grid-cols-4 sm:p-5">
        {(
          [
            ["Currency", batch.currency],
            ["Payments", String(batch.lines.length)],
            ["Created by", batch.created_by_name],
            ["Created", formatDate(batch.batch_created_at)],
          ] as [string, string][]
        ).map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="eyebrow">{k}</dt>
            <dd className="mt-0.5 font-semibold break-words text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-sm text-ink">
        Control total: <span className="font-semibold tabular-nums">{batch.currency} {formatCents(totalCents)}</span> across{" "}
        {batch.lines.length} payment{batch.lines.length === 1 ? "" : "s"}. Check it against the total shown by the bank before
        you release the payment. The downloaded file has no total row.
      </p>
      {mismatches > 0 && (
        <p role="note" className="mt-2 rounded-xl border border-brand-300 bg-amber-50 p-3 text-sm text-brand-800">
          {mismatches} line{mismatches === 1 ? " has" : "s have"} a document mismatch (the amount on the uploaded document did
          not match the request). It was acknowledged when this listing was created.
        </p>
      )}

      <section className="mt-5" aria-labelledby="dl-h">
        <h2 id="dl-h" className="mb-2 text-lg font-semibold text-ink">
          Download for the bank
        </h2>
        {downloadable ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:gap-4">
            <a href={`${base}?format=xlsx`} className="btn-primary px-4">
              Download Excel (.xlsx)
            </a>
            <a href={`${base}?format=csv`} className="btn-secondary px-4">
              Download CSV
            </a>
          </div>
        ) : (
          <p className="text-sm text-muted">This listing was voided, so it can no longer be downloaded.</p>
        )}
        <p className="mt-2 text-xs text-muted">
          Prefer the Excel file: it keeps leading zeros in account numbers. If you open the CSV in Excel, import the
          account column as text. Each download is recorded in the audit trail. The file contains full account numbers:
          keep it safe and delete it after uploading it to the bank.
        </p>
      </section>

      <BatchActions batchId={id} status={batch.batch_status} batchNo={batch.batch_no} totalLabel={formatMoney(totalCents / 100, batch.currency)} count={batch.lines.length} />

      <section className="mt-6" aria-labelledby="lines-h">
        <h2 id="lines-h" className="mb-2 text-lg font-semibold text-ink">
          Payments in this listing
        </h2>
        <p className="mb-2 text-xs text-muted">Account numbers are masked here; the downloaded file has them in full.</p>
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <caption className="sr-only">Payments in {batch.batch_no}</caption>
            <thead className="border-b border-line bg-sunken text-xs tracking-wide text-muted uppercase">
              <tr>
                <th scope="col" className="px-3 py-2">#</th>
                <th scope="col" className="px-3 py-2">Reference</th>
                <th scope="col" className="px-3 py-2">Payee</th>
                <th scope="col" className="px-3 py-2">Bank / account</th>
                <th scope="col" className="px-3 py-2 text-right">Amount</th>
                <th scope="col" className="px-3 py-2">Document</th>
              </tr>
            </thead>
            <tbody>
              {batch.lines.map((l) => (
                <tr key={l.line} className="border-b border-line last:border-0 align-top">
                  <td className="px-3 py-2 tabular-nums">{l.line}</td>
                  <td className="px-3 py-2">
                    <Link href={`/requests/${l.request_id ?? ""}`} className="font-semibold text-brand-700 hover:underline">
                      {l.ref_no}
                    </Link>
                    <span className="block max-w-56 break-words text-xs text-muted">{l.title}</span>
                  </td>
                  <td className="px-3 py-2 break-words">
                    {l.payee_name}
                    <span className="block text-xs text-muted">ref {l.payment_ref}</span>
                  </td>
                  <td className="px-3 py-2">
                    {l.bank_name}
                    <span className="block text-xs tabular-nums text-muted">{maskAccount(l.account_no)}</span>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{formatMoney(Number(l.amount), l.currency)}</td>
                  <td className="px-3 py-2">
                    <DocCheckChip value={l.doc_check} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
