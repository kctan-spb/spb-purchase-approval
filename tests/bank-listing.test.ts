import test from "node:test";
import assert from "node:assert/strict";
import {
  BANK_FORMATS,
  dateMyt,
  digitsOnly,
  formatCents,
  getFormat,
  listingCsv,
  listingFileName,
  listingHeaders,
  listingRows,
  sanitizeRef,
  sanitizeText,
  sumCents,
  toCents,
  totalsByCurrency,
  type BatchLine,
} from "../lib/bank-listing.ts";
import { paymentErrorMessage } from "../lib/payment-errors.ts";

const line = (over: Partial<BatchLine> = {}): BatchLine => ({
  line: 1,
  ref_no: "PR-2026-00012",
  title: "Office chairs",
  vendor: "Chair Co",
  requester_name: "Aina",
  approver_name: "Bala",
  approved_at: "2026-03-05T17:30:00Z",
  payee_name: "Chair Co Sdn Bhd",
  bank_name: "Maybank",
  account_no: "0123456789",
  payment_ref: "PR-2026-00012",
  amount: 1200.5,
  currency: "MYR",
  doc_check: "verified",
  ...over,
});

test("cents arithmetic avoids floating point drift", () => {
  assert.equal(toCents(0.1) + toCents(0.2), 30);
  assert.equal(toCents("1234.5"), 123450);
  assert.equal(toCents(19.99), 1999);
  assert.equal(sumCents([{ amount: 0.1 }, { amount: 0.2 }, { amount: "100.05" }]), 10035);
  assert.equal(formatCents(10035), "100.35");
  assert.equal(formatCents(5), "0.05");
  assert.equal(formatCents(123456789012), "1234567890.12");
  assert.throws(() => toCents("abc"));
});

test("totals per currency are never mixed", () => {
  const t = totalsByCurrency([
    { amount: 10.1, currency: "MYR" },
    { amount: 20.2, currency: "MYR" },
    { amount: 5, currency: "USD" },
  ]);
  assert.deepEqual(t, { MYR: 3030, USD: 500 });
});

test("sanitising strips control characters and collapses spaces", () => {
  assert.equal(sanitizeText("  Chair\r\n  Co\t\u0007 Sdn   Bhd  "), "Chair Co Sdn Bhd");
  assert.equal(sanitizeText(null), "");
  assert.equal(sanitizeText("abcdef", 3), "abc");
  assert.equal(digitsOnly("12-34 56\n78"), "12345678");
  assert.equal(sanitizeRef("--PR 12"), "PR 12");
  assert.equal(sanitizeRef("/=cmd"), "cmd");
});

test("dates are Malaysia time", () => {
  assert.equal(dateMyt("2026-03-05T17:30:00Z"), "2026-03-06");
  assert.equal(dateMyt(null), "");
  assert.equal(dateMyt("nonsense"), "");
});

test("generic listing has the agreed columns and plain amounts", () => {
  assert.deepEqual(listingHeaders(), [
    "Line", "Reference no.", "Payee name", "Bank", "Account no.", "Amount", "Currency", "Payment reference",
    "Description", "Vendor", "Requested by", "Approved by", "Approved on", "Document check",
  ]);
  const rows = listingRows([line({ line: 2, amount: "5" }), line({ line: 1 })]);
  assert.equal(rows[0][0], 1); // sorted by line
  assert.equal(rows[1][5], 500); // cents
  assert.equal(rows[0][12], "2026-03-06");
  assert.deepEqual(Object.keys(BANK_FORMATS), ["listing"]);
  assert.equal(getFormat("maybank"), null);
  assert.equal(getFormat("__proto__"), null);
  assert.ok(getFormat("listing"));
});

test("CSV keeps leading zeros, 2 decimals, no thousands separator, no total row", () => {
  const csv = listingCsv([line({ amount: 1234567.5 }), line({ line: 2, amount: 3 })]);
  const lines = csv.replace(/^﻿/, "").split("\r\n");
  assert.equal(lines.length, 4); // header + 2 rows + trailing empty
  assert.equal(lines[3], "");
  assert.ok(lines[1].includes(",0123456789,1234567.50,MYR,"));
  assert.ok(lines[2].includes(",3.00,"));
  assert.ok(csv.startsWith("﻿"));
});

test("CSV: references and accounts stay clean under formula-injection prefixing", () => {
  const csv = listingCsv([line({ payment_ref: "-5 abc", account_no: "+60 123-456 789", payee_name: "=HYPERLINK(1)" })]);
  const row = csv.split("\r\n")[1];
  assert.ok(row.includes(",60123456789,")); // digits only, no '+'
  assert.ok(row.includes(",5 abc,")); // leading hyphen removed, no apostrophe
  assert.ok(!row.includes("'5 abc"));
  assert.ok(row.includes("'=HYPERLINK(1)")); // free text is neutralised by toCsv
});

test("CSV escapes commas, quotes and line breaks in text", () => {
  const csv = listingCsv([line({ title: 'Chairs, "big"\nones', vendor: null })]);
  assert.ok(csv.includes('"Chairs, ""big"" ones"'));
});

test("file names are header-safe", () => {
  assert.equal(listingFileName("PB-2026-0001", "MYR", "xlsx"), "PB-2026-0001-MYR.xlsx");
  assert.equal(listingFileName('PB"\r\n1', "MYR", "csv"), "PB_1-MYR.csv");
});

test("payment errors map to plain English", () => {
  assert.equal(
    paymentErrorMessage("maker_checker", "x"),
    "Another Finance user must create this listing, because you entered these payee details.",
  );
  assert.match(paymentErrorMessage("ERROR: invalid_account", "x"), /5 to 20 digits/);
  assert.equal(paymentErrorMessage("boom", "fallback"), "fallback");
  assert.equal(paymentErrorMessage(undefined, "fallback"), "fallback");
});
