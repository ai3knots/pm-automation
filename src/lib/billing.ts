// Pure integer-cents commercial & ledger math (zero floating-point drift).
// Safe for both client and server use (zero server imports).

export type SplitShareInput = {
  staffId: string;
  shareBps: number;
};

export type AllocatedSplit = SplitShareInput & {
  amountCents: number;
};

/**
 * Allocates `totalCents` across `shares` (whose `shareBps` must sum to 10,000)
 * using BigInt Hamilton / Largest Remainder method so the allocated cents
 * always sum to `totalCents` with zero penny drift.
 */
export function allocateSplitCents<T extends SplitShareInput>(
  totalCents: number,
  shares: readonly T[],
): (T & { amountCents: number })[] {
  if (!Number.isInteger(totalCents) || totalCents < 0) {
    throw new Error(`totalCents must be a non-negative integer, got ${totalCents}`);
  }
  if (shares.length === 0) {
    throw new Error("At least one split share is required");
  }

  let totalBps = 0;
  for (const s of shares) {
    if (!Number.isInteger(s.shareBps) || s.shareBps <= 0 || s.shareBps > 10_000) {
      throw new Error(`Invalid shareBps ${s.shareBps} for staff ${s.staffId}`);
    }
    totalBps += s.shareBps;
  }
  if (totalBps !== 10_000) {
    throw new Error(`Split shares must sum to 10000 bps (got ${totalBps})`);
  }

  const totalBig = BigInt(totalCents);
  const denom = BigInt(10_000);

  const entries = shares.map((share, index) => {
    const exact = totalBig * BigInt(share.shareBps);
    const floor = exact / denom;
    const remainder = exact % denom;
    return { share, index, floor, remainder };
  });

  const floorSum = entries.reduce((acc, e) => acc + e.floor, BigInt(0));
  const leftover = Number(totalBig - floorSum);

  // Distribute leftover pennies by largest remainder, tie-breaking by original order.
  const byRemainder = [...entries].sort((a, b) => {
    if (b.remainder > a.remainder) return 1;
    if (b.remainder < a.remainder) return -1;
    return a.index - b.index;
  });

  const bonus = new Set<number>();
  for (let i = 0; i < leftover; i += 1) {
    bonus.add(byRemainder[i].index);
  }

  return entries.map((e) => ({
    ...e.share,
    amountCents: Number(e.floor + (bonus.has(e.index) ? BigInt(1) : BigInt(0))),
  }));
}

export type DealBalancePaymentInput = {
  kind: "front_sale" | "upsell" | "installment_scheduled" | "refund" | "chargeback" | "expense";
  approvalStatus: "pending" | "approved" | "rejected";
  amountCents: number;
};

export type DealBalanceState = "owed" | "overpaid" | "paid";

export type DealBalanceDto = {
  grossAmountCents: number;
  approvedCollectedCents: number;
  approvedReversedCents: number;
  approvedPaidCents: number;
  approvedExpensesCents: number;
  pendingNetCents: number;
  remainingCents: number;
  owedCents: number;
  overpaidCents: number;
  balanceState: DealBalanceState;
};

/** Mirrors the SQL `deal_balances_v` view in pure integer cents. */
export function computeDealBalance(
  grossAmountCents: number,
  payments: readonly DealBalancePaymentInput[],
): DealBalanceDto {
  let approvedCollectedCents = 0;
  let approvedReversedCents = 0;
  let approvedExpensesCents = 0;
  let pendingCollected = 0;
  let pendingReversed = 0;

  for (const p of payments) {
    if (p.approvalStatus === "approved") {
      if (p.kind === "front_sale" || p.kind === "upsell") {
        approvedCollectedCents += p.amountCents;
      } else if (p.kind === "refund" || p.kind === "chargeback") {
        approvedReversedCents += p.amountCents;
      } else if (p.kind === "expense") {
        approvedExpensesCents += p.amountCents;
      }
    } else if (p.approvalStatus === "pending") {
      if (p.kind === "front_sale" || p.kind === "upsell") {
        pendingCollected += p.amountCents;
      } else if (p.kind === "refund" || p.kind === "chargeback") {
        pendingReversed += p.amountCents;
      }
    }
  }

  const approvedPaidCents = approvedCollectedCents - approvedReversedCents;
  const pendingNetCents = pendingCollected - pendingReversed;
  const remainingCents = grossAmountCents - approvedPaidCents;
  const owedCents = Math.max(0, remainingCents);
  const overpaidCents = Math.max(0, approvedPaidCents - grossAmountCents);
  const balanceState: DealBalanceState =
    remainingCents > 0 ? "owed" : remainingCents < 0 ? "overpaid" : "paid";

  return {
    grossAmountCents,
    approvedCollectedCents,
    approvedReversedCents,
    approvedPaidCents,
    approvedExpensesCents,
    pendingNetCents,
    remainingCents,
    owedCents,
    overpaidCents,
    balanceState,
  };
}

export function formatCents(cents: number | null | undefined, currency = "USD"): string {
  if (cents === null || cents === undefined) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

export function formatBps(bps: number): string {
  return `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;
}
