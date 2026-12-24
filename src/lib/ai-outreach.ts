// What the AI may propose when it writes to a client, and the checks every outgoing text must
// pass in code. Pure, so tests and the server use the same rules. The AI never names a recipient
// or a sender: it writes words, and the server decides where they go.
import { z } from "zod";

import { formatDate } from "./dates";
import { screenText } from "./screen";

export const OUTREACH_PROMPT_VERSION = "outreach-3";

/** What kind of email this is. Only these three can ever go without a person. */
export const EMAIL_INTENTS = ["nudge", "scheduling_offer", "reply"] as const;
export type EmailIntent = (typeof EMAIL_INTENTS)[number];
/** Any email the AI sends: also one the client asked June for on a call. Never chosen by the writer. */
export type SendIntent = EmailIntent | "follow_up";

/** What a client's email is about. Only the first three can be answered without a person. */
export const INBOUND_INTENTS = [
  "question_status",
  "question_process",
  "scheduling",
  "complaint",
  "price_or_scope",
  "refund_or_legal",
  "cancellation",
  "decision_or_approval",
  "thanks_or_fyi",
  "other",
] as const;
export type InboundIntent = (typeof INBOUND_INTENTS)[number];

export const ANSWERABLE_INTENTS: readonly InboundIntent[] = [
  "question_status",
  "question_process",
  "scheduling",
];

export const INBOUND_INTENT_LABELS: Record<InboundIntent, string> = {
  question_status: "a question about where things stand",
  question_process: "a question about how the process works",
  scheduling: "a question about times or a call",
  complaint: "a complaint or unhappiness",
  price_or_scope: "price, payment or scope",
  refund_or_legal: "a refund or legal matter",
  cancellation: "cancelling",
  decision_or_approval: "a decision or approval",
  thanks_or_fyi: "thanks or information only",
  other: "something else",
};

export const inboundClass = z.strictObject({
  intent: z.enum(INBOUND_INTENTS),
  /** 0 to 1. Below the bar in the policy, a person reads it. */
  confidence: z.number().min(0).max(1),
  /** True if the sender sounds upset, hurried or at risk of leaving. */
  upset: z.boolean(),
});
export type InboundClass = z.infer<typeof inboundClass>;

/** What a person needs in order to deal with an email the AI may not answer by itself. */
export const emailForPerson = z.strictObject({
  title: z.string().min(1).max(110),
  wants: z.string().min(1).max(300),
  next: z.string().min(1).max(300),
  /** The answer to send, with a gap in square brackets for each thing only a person knows. */
  reply: z.string().max(1100).nullable(),
});
export type EmailForPerson = z.infer<typeof emailForPerson>;

/** The gaps left in a draft, such as "[price]", each once. */
export const blanksIn = (text: string) => [...new Set(text.match(/\[[^[\]\n]{2,60}\]/g) ?? [])];

/** Why an email is left to a person, by what it is about. */
export const WHY_A_PERSON: Record<InboundIntent, string> = {
  question_status: "the AI assistant was not sure enough to answer this by itself.",
  question_process: "the AI assistant was not sure enough to answer this by itself.",
  scheduling: "the AI assistant was not sure enough to answer this by itself.",
  complaint: "an unhappy client should hear from a person.",
  price_or_scope: "prices and extra work are for a person to answer.",
  refund_or_legal: "refunds and legal matters are for a person to answer.",
  cancellation: "cancelling or pausing is for a person to answer.",
  decision_or_approval: "a client’s decision is for a person to act on.",
  thanks_or_fyi: "the AI assistant was not sure enough to answer this by itself.",
  other: "the AI assistant was not sure enough to answer this by itself.",
};

const reasoning = {
  /** Why, in one sentence for the person who reads the log. */
  rationale: z.string().min(1).max(300),
  /** Where in the facts this came from. */
  evidence: z.array(z.string().max(200)).max(5),
};

/** The typed actions the AI may propose about outreach. Nothing else exists to be proposed. */
export const outreachAction = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("send_email"),
    intent: z.enum(EMAIL_INTENTS),
    subject: z.string().min(1).max(120),
    body: z.string().min(1).max(1500),
    /**
     * The approved knowledge topic the email explains how we work from, if any. The gate checks
     * it is a real approved topic; a process answer without one waits for a person.
     */
    knowledgeTopic: z.string().max(60).nullable().optional(),
    ...reasoning,
  }),
  z.strictObject({
    type: z.literal("escalate"),
    to: z.enum(["pm", "am", "both"]),
    title: z.string().min(1).max(120),
    summary: z.string().min(1).max(600),
    ...reasoning,
  }),
  z.strictObject({
    type: z.literal("none"),
    ...reasoning,
  }),
]);
export type OutreachAction = z.infer<typeof outreachAction>;

export const outreachResult = z.strictObject({
  actions: z.array(outreachAction).max(3),
});

export const rubricResult = z.strictObject({
  safe_to_send: z.boolean(),
  problems: z.array(z.string().max(200)).max(5),
});

/** Added to every email the AI sends by itself, so the client knows. */
export const AI_FOOTER =
  "\n\nThis message was written by our team’s AI assistant. Reply to this email and a person will read it.\n\nMarketing & Publishing House";

export const MAX_BODY_CHARS = 1200;

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
];
const DAY_NAMES = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const NUMBER_WORDS = "a|an|one|two|three|four|five|six|seven|eight|nine|ten|few|couple|several|\\d+";

/** Words that make a promise, quote a price or claim a result. None may appear. */
const COMMITMENT_PATTERNS: [RegExp, string][] = [
  [/\b(guarantee[sd]?|promise[sd]?|definitely|certainly|for sure|without fail|no doubt|assure[sd]?)\b/i, "a promise or guarantee"],
  [/\b(refund|reimburse|compensat\w*|discount|free of charge|for free|complimentary|waive[sd]?|credit)\b/i, "money or a concession"],
  [/\b(price|pricing|cost|costs|fee|fees|invoice|payment|pay|paid|charge[sd]?|quote|upgrade|extra service)\b/i, "money or a sale"],
  [/\b(best.?sell\w*|number one|#1|top[- ]ranked|ranking|viral|media coverage|press coverage|guaranteed sales)\b/i, "a claim about results"],
  [/\b(legal|lawyer|solicitor|attorney|lawsuit|sue|contract|copyright|trademark|liability|breach)\b/i, "a legal statement"],
  [/\b(today|tonight|tomorrow|yesterday|this (morning|afternoon|evening|week|weekend)|next (week|month|year|monday|tuesday|wednesday|thursday|friday)|end of (the )?(day|week|month))\b/i, "a time we have not been given"],
  [new RegExp(`\\b(in|within|after|over the next)\\s+(${NUMBER_WORDS})\\s+(business\\s+|working\\s+)?(minute|hour|day|week|month)s?\\b`, "i"), "a new timeframe"],
  [/\b(asap|as soon as possible|shortly|very soon|right away|immediately|by the weekend)\b/i, "a vague deadline"],
  [/\bwe (will|'ll|’ll|shall) (be (ready|done|finished|sending)|send|deliver|have (it|this|that))\b/i, "a commitment"],
  [/\bby (monday|tuesday|wednesday|thursday|friday|saturday|sunday|noon|midnight|end|eod|cob)\b/i, "a new deadline"],
];

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"')]+|\b[a-z0-9-]+\.(?:com|net|org|io|co|uk|app|dev|me|us|info|biz|link|ly)\b[^\s<>"')]*/gi;

/** Every http link, address-like domain or www in a text. */
export const linksIn = (text: string) => text.match(URL_PATTERN) ?? [];

const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

/**
 * What the text is allowed to say about dates and numbers: whatever the facts contain. An ISO
 * date in the facts also allows the way a person would write it ("3 Mar 2026", "March").
 */
function groundedFrom(facts: string) {
  const words = new Set<string>();
  const digits = new Set<string>();
  const add = (text: string) => {
    for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) words.add(w);
    for (const d of text.match(/\d+/g) ?? []) digits.add(String(Number(d)));
  };
  add(facts);
  for (const [, y, m, d] of facts.matchAll(ISO_DATE)) {
    const monthIndex = Number(m) - 1;
    add(formatDate(`${y}-${m}-${d}`));
    const full = MONTH_NAMES[monthIndex];
    if (full) add(full);
    const weekday = DAY_NAMES[(new Date(`${y}-${m}-${d}T00:00:00Z`).getUTCDay() + 6) % 7];
    add(weekday);
  }
  return { words, digits };
}

export type TextCheck = { ok: boolean; problems: string[] };

/**
 * The checks that need no model. The text may contain: no sensitive details, no link that
 * was not handed to it, no price, promise, guarantee or legal talk, no time or number the
 * facts do not already contain, and a sensible length.
 */
export function checkOutboundText(
  text: string,
  { facts, allowedLinks = [] }: { facts: string; allowedLinks?: string[] },
): TextCheck {
  const problems: string[] = [];
  if (screenText(text).length > 0) problems.push("it reads like sensitive details");
  if (text.length > MAX_BODY_CHARS) problems.push("it is too long");
  const allowed = new Set(allowedLinks.map((l) => l.toLowerCase()));
  for (const link of linksIn(text)) {
    if (!allowed.has(link.toLowerCase())) problems.push("it has a link that was not given");
  }
  // Nobody is told an address, and nothing is "sent on" to one: the AI has none to give.
  if (/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i.test(text)) problems.push("it has an email address");
  for (const [pattern, what] of COMMITMENT_PATTERNS) {
    if (pattern.test(text)) problems.push(`it contains ${what}`);
  }
  const grounded = groundedFrom(facts);
  const textWithoutLinks = allowedLinks.reduce((t, l) => t.split(l).join(" "), text);
  const lower = textWithoutLinks.toLowerCase();
  for (const word of [...MONTH_NAMES, ...DAY_NAMES]) {
    if (new RegExp(`\\b${word}\\b`).test(lower) && !grounded.words.has(word)) {
      // "may" and "march" are also ordinary words; only a month followed or preceded by a day number counts.
      const asDate = new RegExp(`\\b${word}\\b\\s+\\d{1,2}\\b|\\b\\d{1,2}(st|nd|rd|th)?\\s+(of\\s+)?${word}\\b`).test(lower);
      if (DAY_NAMES.includes(word) || asDate) problems.push(`it names a date (${word}) that the facts do not contain`);
    }
  }
  for (const d of textWithoutLinks.match(/\d+/g) ?? []) {
    if (!grounded.digits.has(String(Number(d)))) {
      problems.push(`it has a number (${d}) that the facts do not contain`);
      break;
    }
  }
  return { ok: problems.length === 0, problems: [...new Set(problems)] };
}
