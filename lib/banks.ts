// Banks Finance can choose for a payee. This list is enforced by the database (is_valid_bank in migration 0008):
// the strings must match exactly. Pure module, unit-tested.

export const BANKS = [
  "Maybank",
  "CIMB Bank",
  "Public Bank",
  "RHB Bank",
  "Hong Leong Bank",
  "AmBank",
  "Bank Islam",
  "Bank Rakyat",
  "Bank Muamalat",
  "Affin Bank",
  "Alliance Bank",
  "OCBC Bank",
  "UOB",
  "HSBC",
  "Standard Chartered",
  "Citibank",
  "BSN",
  "Agrobank",
  "MBSB Bank",
] as const;

export type BankName = (typeof BANKS)[number];

export function isValidBank(v: string | null | undefined): v is BankName {
  return typeof v === "string" && (BANKS as readonly string[]).includes(v);
}

/** Account numbers: digits only, 5 to 20 of them (same rule as the database). Spaces and dashes are removed first. */
export function normaliseAccount(v: string | null | undefined): string {
  return (v ?? "").replace(/[\s-]/g, "");
}

export function isValidAccount(v: string): boolean {
  return /^[0-9]{5,20}$/.test(v);
}

/** Payment reference: 1 to 20 characters, letters, digits, space, slash and hyphen (same rule as the database). */
export function isValidPaymentRef(v: string): boolean {
  return v.length >= 1 && v.length <= 20 && /^[A-Za-z0-9 /-]+$/.test(v);
}

/** Shows only the last 4 digits, e.g. "********1234". Same shape as the database's mask_account(). */
export function maskAccount(v: string | null | undefined): string {
  if (!v) return "";
  return "*".repeat(Math.max(v.length - 4, 0)) + v.slice(-4);
}
