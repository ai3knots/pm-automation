// Money is stored in whole US cents.

const USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "$1,500.00" (or "-$50.00"), or "not confirmed". */
export function formatMoney(cents: number | null) {
  if (cents === null) return "not confirmed";
  return USD.format(cents / 100);
}

export function formatPriceRange(minCents: number, maxCents: number) {
  return minCents === maxCents
    ? formatMoney(minCents)
    : `${formatMoney(minCents)} to ${formatMoney(maxCents)}`;
}

/** Typed dollars to cents. Blank is null. Throws if it is not an amount. */
export function parseDollars(text: string) {
  const amount = text.replace(/[$,\s]/g, "");
  if (amount === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(amount)) throw new Error(`"${text}" is not an amount in dollars`);
  return Math.round(Number(amount) * 100);
}

export const toDollars = (cents: number | null | undefined) =>
  cents === null || cents === undefined ? "" : (cents / 100).toFixed(2);
