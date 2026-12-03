import test from "node:test";
import assert from "node:assert/strict";
import { BANKS, isValidAccount, isValidBank, isValidPaymentRef, maskAccount, normaliseAccount } from "../lib/banks.ts";

test("bank list matches the database list exactly", () => {
  assert.deepEqual([...BANKS], [
    "Maybank", "CIMB Bank", "Public Bank", "RHB Bank", "Hong Leong Bank", "AmBank", "Bank Islam", "Bank Rakyat",
    "Bank Muamalat", "Affin Bank", "Alliance Bank", "OCBC Bank", "UOB", "HSBC", "Standard Chartered", "Citibank",
    "BSN", "Agrobank", "MBSB Bank",
  ]);
  assert.equal(new Set(BANKS).size, BANKS.length);
});

test("isValidBank is exact", () => {
  assert.ok(isValidBank("Maybank"));
  assert.ok(!isValidBank("maybank"));
  assert.ok(!isValidBank("Maybank "));
  assert.ok(!isValidBank(""));
  assert.ok(!isValidBank(null));
});

test("account numbers: spaces/dashes removed, 5 to 20 digits", () => {
  assert.equal(normaliseAccount(" 0123-4567 89 "), "0123456789");
  assert.ok(isValidAccount("01234"));
  assert.ok(!isValidAccount("1234"));
  assert.ok(!isValidAccount("1".repeat(21)));
  assert.ok(!isValidAccount("12345a"));
  assert.ok(isValidAccount("00000123456789"));
});

test("payment reference rules", () => {
  assert.ok(isValidPaymentRef("PR-2026-00012"));
  assert.ok(!isValidPaymentRef(""));
  assert.ok(!isValidPaymentRef("A".repeat(21)));
  assert.ok(!isValidPaymentRef("bad_ref"));
});

test("masking keeps only the last four digits", () => {
  assert.equal(maskAccount("0123456789"), "******6789");
  assert.equal(maskAccount("1234"), "1234");
  assert.equal(maskAccount(null), "");
});
