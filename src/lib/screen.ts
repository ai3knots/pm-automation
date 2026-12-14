// A last check on free text before a voice agent may see it. It recognises common
// shapes only, so it is a backstop: the real protection is that the agent's view
// is built from a short list of fields (see src/server/agent/context.ts).

export const SCREEN_REASONS = [
  "credential",
  "id_or_payment",
  "birth_date",
  "address",
  "claim",
  "price",
] as const;
export type ScreenReason = (typeof SCREEN_REASONS)[number];

export const SCREEN_REASON_LABELS: Record<ScreenReason, string> = {
  credential: "a password or login",
  id_or_payment: "an ID or payment detail",
  birth_date: "a date of birth",
  address: "a home address",
  claim: "a guarantee, sales or ranking claim",
  price: "a price",
};

const PATTERNS: Record<ScreenReason, RegExp[]> = {
  credential: [
    /\b(pass ?words?|passwd|pwd|pass ?codes?|pass ?phrase|logins?|credentials|user ?names?)\b/i,
    /\blog[ -]in (details|info|information)\b/i,
    /\b(security (code|question|answer)|api[ -]?key|secret key|one[- ]time (code|password)|otp)\b/i,
    /\bpin\b\s*(code|number)?\s*(is\b|:|=|\d)/i,
  ],
  id_or_payment: [
    /\b(social security|ssn|passport|driver['’]?s licen[cs]e|national id|tax id)\b/i,
    /\b(routing number|account number|bank account|iban|sort code|(credit|debit) card|card number|cvv|cvc)\b/i,
    /\b\d{3}-\d{2}-\d{4}\b/,
  ],
  birth_date: [/\b(d\.?o\.?b\b|date of birth|birth ?date|birthday|born on)/i],
  address: [
    /\bhome address\b/i,
    /\b\d{1,5}\s+(?:[A-Z][a-z]+\s+){1,3}(?:Street|Road|Avenue|Lane|Drive|Boulevard|Court|St|Rd|Ave|Blvd)\b/,
  ],
  claim: [
    /\bguarantee(d|s|ing)?\b/i,
    /\bbest[\s-]?sell(er|ers|ing)\b/i,
    /(#\s?1\b|\bnumber one\b)[^.]{0,30}\b(rank|chart|list|spot)/i,
    /\b(will|going to|certain to|sure to)\s+(definitely\s+)?(sell|rank|top the|chart|go viral)/i,
    /\b(fox news|ny ?times|new york times|forbes|usa today)\b/i,
  ],
  price: [
    /[$£€₨]\s?\d/,
    /\b\d[\d,.]*\s?(usd|gbp|eur|pkr|dollars?|pounds|euros?|rupees)\b/i,
    /\brs\.?\s?\d/i,
  ],
};

/** A 13 to 19 digit number that passes the check used on payment cards. ISBNs are left alone. */
function hasCardNumber(text: string) {
  return (text.match(/\d(?:[ -]?\d){12,18}/g) ?? []).some((found) => {
    const digits = found.replace(/\D/g, "");
    if (digits.length === 13 && /^97[89]/.test(digits)) return false;
    const sum = [...digits].reverse().reduce((total, digit, index) => {
      const value = Number(digit) * (index % 2 ? 2 : 1);
      return total + (value > 9 ? value - 9 : value);
    }, 0);
    return sum % 10 === 0;
  });
}

/**
 * A secret actually written out, not only mentioned. For what a client writes
 * about their book, where a passport or a birthday is usually just the story.
 */
export const holdsSecret = (text: string) =>
  /\b(pass ?words?|passwd|pwd|pass ?codes?|log[ -]?in)\b\s*(is\b|are\b|:|=)\s*\S/i.test(text) ||
  /\b\d{3}-\d{2}-\d{4}\b/.test(text) ||
  hasCardNumber(text);

/** Things that must never be stored, whoever says them. */
const NEVER_STORED: readonly ScreenReason[] = [
  "credential",
  "id_or_payment",
  "birth_date",
  "address",
];

/** Why this text must not be saved at all. Empty means nothing was recognised. */
export const sensitiveIn = (text: string) =>
  screenText(text).filter((reason) => NEVER_STORED.includes(reason));

/**
 * Removes lines of a call that carry something never to be stored, and the
 * caller's next line, which is often the answer to the question just asked.
 */
export function redactTranscript<T extends { speaker: string; text: string }>(lines: T[]): T[] {
  let answerNext = false;
  return lines.map((line) => {
    const reasons = sensitiveIn(line.text);
    if (reasons.length > 0) {
      answerNext = true;
      const found = reasons.map((r) => SCREEN_REASON_LABELS[r]).join(" and ");
      return { ...line, text: `[Removed: reads like ${found}]` };
    }
    if (answerNext && line.speaker === "caller") {
      answerNext = false;
      return { ...line, text: "[Removed: followed something sensitive]" };
    }
    return line;
  });
}

/**
 * For text June may read in full (an email, a file, a form answer): each sentence or line
 * that carries something never to be stored is replaced by a short note saying what kind of
 * thing it was, and the rest is kept. So June can still say "I see you sent your login;
 * we never need that" without ever seeing it.
 */
export function redactText(text: string): { text: string; withheld: ScreenReason[] } {
  const found = new Set<ScreenReason>();
  // Split after sentence ends and at line breaks, keeping the separators.
  const pieces = text.split(/(\n+|(?<=[.!?])\s+)/);
  const kept = pieces.map((piece) => {
    if (!piece.trim() || /^\s+$/.test(piece)) return piece;
    const reasons = sensitiveIn(piece);
    if (reasons.length === 0 && !holdsSecret(piece)) return piece;
    const named = reasons.length > 0 ? reasons : (["credential"] as ScreenReason[]);
    for (const reason of named) found.add(reason);
    return `[withheld: ${named.map((r) => SCREEN_REASON_LABELS[r]).join(" and ")}]`;
  });
  return { text: kept.join(""), withheld: [...found] };
}

/** Why this text should not reach a voice agent. Empty means nothing was recognised. */
export function screenText(text: string): ScreenReason[] {
  return SCREEN_REASONS.filter(
    (reason) =>
      PATTERNS[reason].some((pattern) => pattern.test(text)) ||
      (reason === "id_or_payment" && hasCardNumber(text)),
  );
}
