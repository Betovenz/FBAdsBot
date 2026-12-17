/**
 * Currency conversion helpers for Meta Marketing API minor/major units
 * and Ad Account ID normalization.
 */

export const ZERO_DECIMAL_CURRENCIES = new Set([
  "JPY",
  "KRW",
  "VND",
  "CLP",
  "HUF",
  "ISK",
  "PYG",
  "TWD",
]);

const CURRENCY_SYMBOLS = {
  THB: "฿",
  USD: "$",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  SGD: "S$",
  MYR: "RM",
  VND: "₫",
  KRW: "₩",
  TWD: "NT$",
  AUD: "A$",
};

export function getCurrencyOffset(currency = "THB") {
  const code = String(currency || "THB").trim().toUpperCase();
  return ZERO_DECIMAL_CURRENCIES.has(code) ? 1 : 100;
}

export function toMinorUnits(majorAmount, currency = "THB") {
  const num = Number(majorAmount);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * getCurrencyOffset(currency));
}

export function fromMinorUnits(minorAmount, currency = "THB") {
  if (minorAmount === null || minorAmount === undefined || minorAmount === "") {
    return null;
  }
  const num = Number(minorAmount);
  if (!Number.isFinite(num)) return null;
  return num / getCurrencyOffset(currency);
}

export function formatCurrency(majorAmount, currency = "THB") {
  if (majorAmount === null || majorAmount === undefined || !Number.isFinite(Number(majorAmount))) {
    return "—";
  }
  const code = String(currency || "THB").trim().toUpperCase();
  const offset = getCurrencyOffset(code);
  const value = Number(majorAmount);
  const symbol = CURRENCY_SYMBOLS[code] || `${code} `;
  const digits = offset === 1 ? 0 : (Math.abs(value - Math.round(value)) < 0.005 ? 0 : 2);
  const formatted = value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${symbol}${formatted}`;
}

export function normalizeAccountId(accountId) {
  const raw = String(accountId || "").trim();
  if (!raw) return "";
  const digits = raw.replace(/^(?:act_+)+/i, "");
  return digits ? `act_${digits}` : "";
}

export function stripActPrefix(accountId) {
  return String(accountId || "").trim().replace(/^(?:act_+)+/i, "");
}
