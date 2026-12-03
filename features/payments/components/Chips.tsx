const CHIP = "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset";

const DOC: Record<string, { label: string; style: string }> = {
  verified: { label: "Document matches", style: "bg-emerald-50 text-emerald-900 ring-emerald-300" },
  probable: { label: "Document probably matches", style: "bg-emerald-50 text-emerald-900 ring-emerald-300" },
  mismatch: { label: "Document mismatch", style: "bg-amber-50 text-brand-800 ring-brand-400 font-bold" },
  unreadable: { label: "Document unreadable", style: "bg-sunken text-ink ring-line" },
  unsupported: { label: "Document not checkable", style: "bg-sunken text-ink ring-line" },
  error: { label: "Document check failed", style: "bg-sunken text-ink ring-line" },
  not_checked: { label: "Document not checked yet", style: "bg-sunken text-ink ring-line" },
  none: { label: "No document", style: "bg-sunken text-muted ring-line" },
};

export const MISMATCH_EXPLANATION =
  "The amount found on the uploaded document does not match the amount typed on the request. Open the request and check the document before paying.";

export function DocCheckChip({ value }: { value: string }) {
  const d = DOC[value] ?? { label: value, style: "bg-sunken text-ink ring-line" };
  return (
    <span className={`${CHIP} ${d.style}`}>
      {value === "mismatch" && <span aria-hidden="true">&#9888;&nbsp;</span>}
      {d.label}
    </span>
  );
}

const PAY: Record<string, { label: string; style: string }> = {
  none: { label: "Details needed", style: "bg-amber-50 text-amber-900 ring-amber-300" },
  ready: { label: "Ready for listing", style: "bg-sky-50 text-sky-900 ring-sky-300" },
  exported: { label: "In payment listing", style: "bg-violet-50 text-violet-900 ring-violet-300" },
  paid: { label: "Paid", style: "bg-emerald-50 text-emerald-900 ring-emerald-300" },
  void: { label: "Void", style: "bg-sunken text-muted ring-line" },
};

export function PaymentChip({ status, label }: { status: string | null; label?: string }) {
  const p = PAY[status ?? "none"] ?? { label: String(status), style: "bg-sunken text-ink ring-line" };
  return <span className={`${CHIP} ${p.style}`}>{label ?? p.label}</span>;
}

/** Batch status: exported (waiting to be paid), paid, void. */
export function BatchChip({ status }: { status: string }) {
  const map: Record<string, { label: string; style: string }> = {
    exported: { label: "Awaiting payment", style: "bg-violet-50 text-violet-900 ring-violet-300" },
    paid: { label: "Paid", style: "bg-emerald-50 text-emerald-900 ring-emerald-300" },
    void: { label: "Void", style: "bg-sunken text-muted ring-line" },
  };
  const p = map[status] ?? { label: status, style: "bg-sunken text-ink ring-line" };
  return <span className={`${CHIP} ${p.style}`}>{p.label}</span>;
}
