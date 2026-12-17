// Base-62 lexicographical midpoint generator for fractional ordering.
// Zero external dependencies; output sorts identically in JS and Postgres C/UTF-8 collation.

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length; // 62
const MID_CHAR = DIGITS[Math.floor(BASE / 2)]; // "V"

function digitIndex(ch: string): number {
  const idx = DIGITS.indexOf(ch);
  if (idx === -1) {
    throw new Error(`Invalid fractional index character: "${ch}"`);
  }
  return idx;
}

/**
 * Generates a base-62 key that sorts strictly between `a` and `b`.
 * - `generateKeyBetween(null, null)` -> `"V"`
 * - `generateKeyBetween(a, null)` -> key strictly greater than `a`
 * - `generateKeyBetween(null, b)` -> key strictly less than `b`
 * - `generateKeyBetween(a, b)` -> key with `a < key < b`
 */
export function generateKeyBetween(
  a: string | null | undefined,
  b: string | null | undefined,
): string {
  const left = a ?? "";
  let right = b ?? "";
  if (left && right && left >= right) {
    throw new Error(`Invalid fractional order: "${left}" >= "${right}"`);
  }

  let prefix = "";
  for (let i = 0; ; i++) {
    const lo = i < left.length ? digitIndex(left[i]) : 0;
    const hi = right ? (i < right.length ? digitIndex(right[i]) : BASE) : BASE;

    if (lo === hi) {
      prefix += DIGITS[lo];
      continue;
    }
    if (hi - lo > 1) {
      return prefix + DIGITS[Math.floor((lo + hi) / 2)];
    }
    // hi - lo === 1: appending DIGITS[lo] keeps the result strictly < right,
    // so from here on we only need to stay strictly > left.
    prefix += DIGITS[lo];
    right = "";
  }
}

/** Generates `count` evenly spaced keys strictly between `a` and `b`. */
export function generateNKeysBetween(
  a: string | null | undefined,
  b: string | null | undefined,
  count: number,
): string[] {
  if (count <= 0) return [];
  if (count === 1) return [generateKeyBetween(a, b)];
  const mid = Math.floor(count / 2);
  const pivot = generateKeyBetween(a, b);
  return [
    ...generateNKeysBetween(a, pivot, mid),
    pivot,
    ...generateNKeysBetween(pivot, b, count - mid - 1),
  ];
}

export { MID_CHAR as DEFAULT_FRACTIONAL_KEY };
