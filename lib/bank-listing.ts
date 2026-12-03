// Builds the payment listing Finance uploads to the bank. Pure functions (no imports except csv) so they can be
// unit-tested with `node --experimental-strip-types`. The XLSX writer lives in lib/bank-listing-xlsx.ts.
//
// All money arithmetic is done in integer cents. Files contain a header row and NO total row, so a bank's
// import tool (or a person) never mistakes a total for a payment line.

import { toCsv } from "./csv.ts";

/** One line of a payment batch, as returned by the database function get_payment_batch(). */
export type BatchLine = {
  line: number;
  /** Present on database rows; not written to the file. */
  request_id?: string;
  ref_no: string;
  title: string;
  vendor: string | null;
  requester_name: string | null;
  approver_name: string | null;
  approved_at: string | null;
  payee_name: string;
  bank_name: string;
  account_no: string;
  payment_ref: string;
  amount: number | string;
  currency: string;
  doc_check: string;
};

// ---- Cents arithmetic ------------------------------------------------------------------------------

/** "1234.5" / 1234.5 -> 123450. Rounds to the nearest cent (amounts come from numeric(14,2)). */
export function toCents(amount: number | string): number {
  const n = typeof amount === "number" ? amount : Number(String(amount).trim());
  if (!Number.isFinite(n)) throw new Error("Invalid amount");
  return Math.round(n * 100);
}

/** 123450 -> "1234.50". Plain digits and a dot: no thousands separator, never exponent notation. */
export function formatCents(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

export function sumCents(lines: { amount: number | string }[]): number {
  return lines.reduce((t, l) => t + toCents(l.amount), 0);
}

/** Integer cents total per currency, e.g. { MYR: 150000 }. Currencies are never added together. */
export function totalsByCurrency(lines: { amount: number | string; currency: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines) out[l.currency] = (out[l.currency] ?? 0) + toCents(l.amount);
  return out;
}

// ---- Sanitising --------------------------------------------------------------------------------------

// Unicode line and paragraph separators (U+2028, U+2029), built from code points so no raw separator is in the source.
const LINE_SEPARATORS = new RegExp("[" + String.fromCharCode(0x2028, 0x2029) + "]+", "g");

/** Removes control characters and line breaks, collapses runs of spaces, trims. Optionally caps the length. */
export function sanitizeText(v: unknown, max?: number): string {
  let s = v === null || v === undefined ? "" : String(v);
  s = s.replace(LINE_SEPARATORS, " ").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
  if (max !== undefined && s.length > max) s = s.slice(0, max).trim();
  return s;
}

/** Keeps digits only (account numbers). */
export function digitsOnly(v: unknown): string {
  return v === null || v === undefined ? "" : String(v).replace(/\D+/g, "");
}

/**
 * Payment reference for the file: sanitised, and leading hyphens/slashes/spaces removed so no spreadsheet or CSV
 * tool can mistake it for a formula or a negative number.
 */
export function sanitizeRef(v: unknown): string {
  return sanitizeText(v, 20).replace(/^[^A-Za-z0-9]+/, "");
}

/** ISO timestamp -> YYYY-MM-DD in Malaysia time (UTC+8). Empty when missing or invalid. */
export function dateMyt(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  return new Date(t + 8 * 3_600_000).toISOString().slice(0, 10);
}

// ---- Formats -----------------------------------------------------------------------------------------

/** "text" cells are written as text (XLSX) so leading zeros survive. "amount" cells are numeric with 2 decimals. */
export type CellKind = "text" | "amount" | "integer";

export type ListingColumn = {
  header: string;
  kind: CellKind;
  /** Approximate width in characters (XLSX). */
  width: number;
  /** For "amount" columns the value is integer cents. */
  value: (l: BatchLine) => string | number;
};

export type BankFormat = {
  id: string;
  label: string;
  columns: ListingColumn[];
};

const LISTING_COLUMNS: ListingColumn[] = [
  { header: "Line", kind: "integer", width: 6, value: (l) => l.line },
  { header: "Reference no.", kind: "text", width: 16, value: (l) => sanitizeText(l.ref_no) },
  { header: "Payee name", kind: "text", width: 32, value: (l) => sanitizeText(l.payee_name, 100) },
  { header: "Bank", kind: "text", width: 20, value: (l) => sanitizeText(l.bank_name) },
  { header: "Account no.", kind: "text", width: 24, value: (l) => digitsOnly(l.account_no) },
  { header: "Amount", kind: "amount", width: 16, value: (l) => toCents(l.amount) },
  { header: "Currency", kind: "text", width: 10, value: (l) => sanitizeText(l.currency) },
  { header: "Payment reference", kind: "text", width: 22, value: (l) => sanitizeRef(l.payment_ref) },
  { header: "Description", kind: "text", width: 40, value: (l) => sanitizeText(l.title, 200) },
  { header: "Vendor", kind: "text", width: 26, value: (l) => sanitizeText(l.vendor) },
  { header: "Requested by", kind: "text", width: 22, value: (l) => sanitizeText(l.requester_name) },
  { header: "Approved by", kind: "text", width: 22, value: (l) => sanitizeText(l.approver_name) },
  { header: "Approved on", kind: "text", width: 14, value: (l) => dateMyt(l.approved_at) },
  { header: "Document check", kind: "text", width: 16, value: (l) => sanitizeText(l.doc_check) },
];

/**
 * Registry of file layouts. Only the generic listing is enabled.
 *
 * FUTURE: a 'maybank' entry for Maybank's bulk-payment upload template.
 * It must be added ONLY from the official template Maybank supplies: exact column order, header names, fixed-width
 * or delimited rules, bank/account code mapping, date and amount formats. It is deliberately NOT implemented here:
 * a guessed layout could send money to the wrong place. When the template arrives, add an entry shaped like
 * `listing` (id, label, columns) and let the download route accept the new id.
 */
export const BANK_FORMATS: Record<string, BankFormat> = {
  listing: {
    id: "listing",
    label: "Payment listing (generic)",
    columns: LISTING_COLUMNS,
  },
};

export const DEFAULT_FORMAT = "listing";

export function getFormat(id: string | null | undefined): BankFormat | null {
  return id && Object.prototype.hasOwnProperty.call(BANK_FORMATS, id) ? BANK_FORMATS[id] : null;
}

/** Cell values per line; "amount" cells are integer cents (the XLSX writer divides by 100 for a numeric cell). */
export function listingRows(lines: BatchLine[], format: BankFormat = BANK_FORMATS.listing): (string | number)[][] {
  return [...lines].sort((a, b) => a.line - b.line).map((l) => format.columns.map((c) => c.value(l)));
}

export function listingHeaders(format: BankFormat = BANK_FORMATS.listing): string[] {
  return format.columns.map((c) => c.header);
}

/** CSV text (BOM, CRLF, header row, no total row). Amounts are written as strings like "1234.50". */
export function listingCsv(lines: BatchLine[], format: BankFormat = BANK_FORMATS.listing): string {
  const rows = listingRows(lines, format).map((r) =>
    r.map((v, i) => (format.columns[i].kind === "amount" ? formatCents(Number(v)) : v)),
  );
  return toCsv(listingHeaders(format), rows);
}

/** File name for a batch download, safe for a Content-Disposition header. */
export function listingFileName(batchNo: string, currency: string, ext: "xlsx" | "csv"): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_");
  return `${safe(batchNo)}-${safe(currency)}.${ext}`;
}
