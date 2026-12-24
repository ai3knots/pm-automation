// What keeps the AI from running away with itself in the background worker: a pause after a run
// of errors from the model (a circuit breaker), and a daily budget of tokens. Pure, so the rules
// can be tested without a model or a clock.

type Env = Record<string, string | undefined>;

export const AI_GUARD = {
  /** Errors in a row from the model before the AI is paused. */
  errorsToPause: 5,
  /** How long it pauses for. */
  pauseMinutes: 15,
  /** Tokens (in and out) a day, unless AI_DAILY_TOKEN_BUDGET says otherwise. */
  dailyTokens: 100_000_000,
  /** What a token the model had already read (a cached one) counts for, as it costs about that much less. */
  cachedTokenShare: 0.1,
  /** How long one answer from the model may take. */
  timeoutSeconds: 60,
} as const;

export type Breaker = {
  /** Errors in a row since the last answer that worked. */
  errors: number;
  /** While set and in the future, nothing is asked of the model. Milliseconds since 1970. */
  pausedUntil: number | null;
};

export const freshBreaker = (): Breaker => ({ errors: 0, pausedUntil: null });

/** Whether the AI is paused right now. */
export const isPaused = (breaker: Breaker, now: number) => breaker.pausedUntil !== null && now < breaker.pausedUntil;

/**
 * The breaker after one answer from the model. An answer that worked starts the count again;
 * the fifth error in a row pauses the AI. Once a pause is over, one more error pauses it again.
 */
export function afterAnswer(breaker: Breaker, ok: boolean, now: number): Breaker {
  if (ok) return freshBreaker();
  const errors = breaker.errors + 1;
  if (errors >= AI_GUARD.errorsToPause) {
    return { errors: AI_GUARD.errorsToPause - 1, pausedUntil: now + AI_GUARD.pauseMinutes * 60_000 };
  }
  return { errors, pausedUntil: breaker.pausedUntil };
}

/** The day's budget of tokens, from AI_DAILY_TOKEN_BUDGET. A blank or bad value means the default. */
export function dailyTokenBudget(env: Env = process.env) {
  const set = Number(env.AI_DAILY_TOKEN_BUDGET?.replaceAll(",", "").replaceAll("_", "").trim());
  return Number.isFinite(set) && set > 0 ? Math.floor(set) : AI_GUARD.dailyTokens;
}

/** How long one answer may take, from AI_TIMEOUT_SECONDS. */
export function aiTimeoutMs(env: Env = process.env) {
  const set = Number(env.AI_TIMEOUT_SECONDS);
  return (Number.isFinite(set) && set > 0 ? set : AI_GUARD.timeoutSeconds) * 1000;
}

export type Availability = { ok: true } | { ok: false; why: string };

/** Whether the background AI jobs may run now, and if not, why, in words for the log. */
export function aiAvailability(input: {
  /** The AI is switched on and its key is set. */
  configured: boolean;
  breaker: Breaker;
  usedToday: number;
  budget: number;
  now: number;
}): Availability {
  if (!input.configured) return { ok: false, why: "The AI is not set up (AI_ENABLED or GEMINI_API_KEY)" };
  if (isPaused(input.breaker, input.now)) {
    const until = new Date(input.breaker.pausedUntil!).toISOString().slice(11, 16);
    return { ok: false, why: `The AI is paused until ${until} UTC after ${AI_GUARD.errorsToPause} errors in a row` };
  }
  if (input.usedToday >= input.budget) {
    return { ok: false, why: `Today's AI budget of ${input.budget.toLocaleString("en-US")} tokens is used up, so it stops until tomorrow` };
  }
  return { ok: true };
}
