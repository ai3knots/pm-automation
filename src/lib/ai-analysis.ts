

/** What a flag is about. */
export const FLAG_KINDS = [
  "ambiguity",
  "contradiction",
  "scope_mismatch",
  "special_request",
  "risk",
] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];

export const FLAG_SEVERITIES = ["low", "medium", "high"] as const;
export type FlagSeverity = (typeof FLAG_SEVERITIES)[number];
