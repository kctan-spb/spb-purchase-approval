// Maps database error tokens (from migration 0008 functions) to plain English. Pure, unit-tested.

const MESSAGES: [string, string][] = [
  ["maker_checker", "Another Finance user must create this listing, because you entered these payee details."],
  ["forbidden", "Only Finance and admin users can do this."],
  ["not_found", "That item no longer exists. Reload the page."],
  ["not_approved", "Only approved requests can be paid."],
  ["wrong_status", "This has already moved on and is no longer in the right state for this action. Reload the page."],
  ["invalid_payee", "Enter the payee name as it appears on the bank account (2 to 100 characters, no line breaks)."],
  ["invalid_bank", "Choose a bank from the list."],
  ["invalid_account", "The account number must be 5 to 20 digits. Spaces and dashes are removed for you."],
  ["invalid_ref", "The payment reference must be 1 to 20 characters: letters, digits, spaces, / and - only."],
  ["empty_batch", "Select at least one request."],
  ["too_many", "A listing can hold at most 500 payments. Select fewer."],
  ["wrong_currency", "All payments in a listing must be in the same currency."],
  ["details_missing", "One of the selected requests has no payee details yet. Reload and enter them first."],
  ["already_batched", "One of the selected requests is already in a payment listing. Reload the page."],
  ["invalid_reason", "Give a reason of at least 5 characters."],
];

export function paymentErrorMessage(message: string | null | undefined, fallback: string): string {
  const m = message ?? "";
  for (const [token, text] of MESSAGES) if (m.includes(token)) return text;
  return fallback;
}
