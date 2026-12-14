// What June may remember about a client between calls, and the plain explanations she may give
// of a brief question. Both are written by the AI at most as a draft: a person approves each one
// before June ever sees it. Pure, so the screens, the AI job and the checks share it.
import { z } from "zod";

import { screenText, sensitiveIn } from "./screen";

export const AFTER_CALL_PROMPT_VERSION = "after-call-2";
export const HELP_PROMPT_VERSION = "help-1";

export const MEMORY_LIMITS = {
  /** Notes proposed from one call. */
  perCall: 3,
  /** Notes kept at once for one client. No more are proposed beyond this. */
  perClient: 20,
  /** Characters in one note, and in one explanation. */
  noteChars: 160,
  helpChars: 400,
  /** Months a note is kept before it lapses. A person can remove it sooner. */
  monthsKept: 12,
  /** Answers waiting for a person to file, above which the next brief call waits. */
  unfiledAnswers: 5,
} as const;

/** The AI's answer after one call: a few things worth remembering, and a check of each answer it proposed. */
const reasoning = { evidence: z.string().max(200) };
export const afterCallPlan = z.strictObject({
  notes: z
    .array(z.strictObject({ note: z.string().min(1).max(MEMORY_LIMITS.noteChars), ...reasoning }))
    .max(8),
  checks: z
    .array(
      z.strictObject({
        id: z.number().int().min(0).max(100),
        verdict: z.enum(["supported", "unclear", "contradicted"]),
        said: z.string().max(200),
      }),
    )
    .max(40),
  /** What the call came to, for June's next call. Facts from the call only. */
  digest: z
    .strictObject({
      summary: z.string().min(1).max(400),
      topics: z.array(z.string().max(80)).max(8),
      confirmed: z.array(z.string().max(200)).max(8),
      weSaidWeWould: z.array(z.string().max(200)).max(6),
      openQuestions: z.array(z.string().max(200)).max(6),
      mood: z.enum(["positive", "neutral", "worried", "upset"]),
    })
    .optional(),
});
export type AfterCallPlan = z.infer<typeof afterCallPlan>;

export const helpDrafts = z.strictObject({
  explanations: z
    .array(
      z.strictObject({
        field: z.string().max(80),
        explanation: z.string().min(1).max(MEMORY_LIMITS.helpChars),
      }),
    )
    .max(60),
});

// A note is shown to June, who speaks to the client: nothing delicate is kept, however it is worded.
const DELICATE =
  /\b(health|medical|illness|ill\b|sick|disease|diagnos\w*|cancer|pregnan\w*|surgery|hospital|therap\w*|depress\w*|religio\w*|church|politic\w*|divorc\w*|lawsuit|sue|legal|lawyer|refund\w*|payment|paid|price|cost\w*|debt|money|salary|income|bank\w*|complain\w*|angry|upset|furious|unhappy|address|birthday|born|age[ds]?|password|passport|visa|citizen\w*|died|death|funeral|grie\w*)\b/i;

/** Why a note must not be kept, or null when it may be offered to a person. */
export function noteProblem(note: string): string | null {
  const text = note.trim();
  if (!text) return "it is empty";
  if (text.length > MEMORY_LIMITS.noteChars) return "it is too long";
  if (screenText(text).length > 0 || sensitiveIn(text).length > 0) return "it reads like private details";
  if (/https?:\/\/|www\./i.test(text) || /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) return "it holds a link or an address";
  if (/\d{4,}/.test(text)) return "it holds a long number";
  if (DELICATE.test(text)) return "it touches a delicate subject";
  return null;
}

/** The same note, said differently, is still the same note. */
export const noteKey = (note: string) =>
  note
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .sort()
    .join(" ");

/** Whether two notes say nearly the same thing: most of the shorter one's words are in the other. */
export function alike(a: string, b: string) {
  const words = (s: string) => new Set(noteKey(s).split(" ").filter(Boolean));
  const [x, y] = [words(a), words(b)];
  const small = x.size <= y.size ? x : y;
  const big = x.size <= y.size ? y : x;
  if (small.size === 0) return true;
  let shared = 0;
  for (const w of small) if (big.has(w)) shared += 1;
  return shared / small.size >= 0.75;
}

export type ClientMemoryDto = {
  id: string;
  note: string;
  /** The book the call was about. */
  bookTitle: string | null;
  approvedBy: string;
  approvedAt: string;
  expiresAt: string;
};

export type QuestionHelpDto = {
  briefType: string;
  brief: string;
  field: string;
  question: string;
  text: string | null;
  status: "none" | "draft" | "approved";
  approvedBy: string | null;
};
