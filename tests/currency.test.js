import test from "node:test";
import assert from "node:assert/strict";
import {
  formatCurrency,
  fromMinorUnits,
  getCurrencyOffset,
  normalizeAccountId,
  stripActPrefix,
  toMinorUnits,
} from "../extension/lib/currency.js";

test("getCurrencyOffset handles 2-decimal and 0-decimal currencies", () => {
  assert.equal(getCurrencyOffset("THB"), 100);
  assert.equal(getCurrencyOffset("USD"), 100);
  assert.equal(getCurrencyOffset("jpy"), 1);
  assert.equal(getCurrencyOffset("VND"), 1);
  assert.equal(getCurrencyOffset("KRW"), 1);
});

test("toMinorUnits and fromMinorUnits convert THB and JPY accurately", () => {
  assert.equal(toMinorUnits(500, "THB"), 50000);
  assert.equal(toMinorUnits(12.34, "USD"), 1234);
  assert.equal(toMinorUnits(5000, "JPY"), 5000);

  assert.equal(fromMinorUnits("50000", "THB"), 500);
  assert.equal(fromMinorUnits(1234, "USD"), 12.34);
  assert.equal(fromMinorUnits(5000, "JPY"), 5000);
  assert.equal(fromMinorUnits(null, "THB"), null);
});

test("formatCurrency renders clean Thai Baht, USD, and JPY strings", () => {
  assert.equal(formatCurrency(1500, "THB"), "฿1,500");
  assert.equal(formatCurrency(64.5, "USD"), "$64.50");
  assert.equal(formatCurrency(5000, "JPY"), "¥5,000");
  assert.equal(formatCurrency(null, "THB"), "—");
});

test("normalizeAccountId avoids duplicate act_ prefix", () => {
  assert.equal(normalizeAccountId("123456"), "act_123456");
  assert.equal(normalizeAccountId("act_123456"), "act_123456");
  assert.equal(normalizeAccountId("act_act_123456"), "act_123456");
  assert.equal(stripActPrefix("act_998877"), "998877");
});
