// The all-in-one June: one long call that can read the client's mail, files, forms and
// public listing, remember earlier calls and keep track of the one in progress. Pure,
// so screens, server and tests agree.

/** Who rang whom. */
export const CALL_DIRECTIONS = ["outbound", "inbound"] as const;

/** Work too slow to finish while the caller waits, done in the background. */
export const JOB_KINDS = [
  "inspect_file",
  "compare_files",
  "look_up_listing",
  "refresh_mail",
  "refresh_forms",
] as const;
export const JOB_STATES = ["queued", "running", "done", "failed", "expired"] as const;

/**
 * What June can have emailed to the client after a call: a recap, the link to a brief
 * form, an email to reply to with a file, or what their plan includes.
 */
export const FOLLOW_UP_KINDS = ["recap", "form_link", "reply_thread", "plan_summary"] as const;
export const FOLLOW_UP_STATES = ["waiting", "sent", "queued", "stopped", "failed"] as const;
export const FOLLOW_UP_RULES = {
  perCall: 4,
  /** The recap waits this long for the call's digest before going without it. */
  waitForDigestMinutes: 20,
  attempts: 3,
} as const;

/**
 * The stages of a call, each a node of June's workflow in ElevenLabs. The CRM keeps the
 * stage on the session and lets each stage use only its own tools (STAGE_TOOLS).
 */
export const CALL_STAGES = ["opening", "conversation", "escalation", "closing"] as const;
export type CallStage = (typeof CALL_STAGES)[number];

/**
 * Why a voice agent made a card. Only a client's own request comes back to June on a
 * later call; cards for the team about a call (reviews, listing checks, a follow-up that
 * could not be emailed) never do.
 */
export const CARD_ORIGINS = ["client_request", "team"] as const;
export type CardOrigin = (typeof CARD_ORIGINS)[number];

/** Where a client's file came from. */
export const FILE_SOURCES = ["email", "form", "version", "upload"] as const;

export type CallDirection = (typeof CALL_DIRECTIONS)[number];
export type JobKind = (typeof JOB_KINDS)[number];
export type JobState = (typeof JOB_STATES)[number];
export type FileSource = (typeof FILE_SOURCES)[number];
export type FollowUpKind = (typeof FOLLOW_UP_KINDS)[number];
export type FollowUpState = (typeof FOLLOW_UP_STATES)[number];

export const JOB_RULES = {
  /** How long a tool waits for its job before handing back a job ID instead. */
  waitMs: 4000,
  /** A queued job nobody started in this long is started by the worker. */
  pickUpAfterMs: 15_000,
  /** A running job that has not finished in this long is taken to have died with its process. */
  staleAfterMs: 3 * 60_000,
  /** After this long a job's result is no use to a call. */
  expireAfterMs: 10 * 60_000,
  attempts: 2,
  perSession: 25,
} as const;

/** What June keeps track of during one call. Stored on the session. */
export type CallState = {
  /** Agenda items already talked about. */
  covered: string[];
  /** What the caller confirmed, in a few words each. */
  confirmed: { topic: string; fact: string }[];
  /** Background work still running for this call. */
  pendingJobs: string[];
  notes: string[];
  /** The agenda item being talked about now. The next topic marks it covered. */
  current?: string | null;
};

export const EMPTY_CALL_STATE: CallState = { covered: [], confirmed: [], pendingJobs: [], notes: [] };

export const CALL_STATE_LIMITS = { confirmed: 60, notes: 30, text: 300 } as const;

/** What a finished call amounted to, for the next one. Written after the call, masked. */
export type CallDigest = {
  summary: string;
  topics: string[];
  confirmed: string[];
  weSaidWeWould: string[];
  openQuestions: string[];
  mood: "positive" | "neutral" | "worried" | "upset";
};

/** Hides all but the first letter of an address, so it can be said aloud to confirm. */
export function maskEmail(address: string) {
  const [name, domain] = address.split("@");
  if (!name || !domain) return "your email on file";
  return `${name[0]}•••@${domain}`;
}

/** The call variable that carries the session token. Its prefix keeps it out of the model's sight. */
export const SESSION_TOKEN_VARIABLE = "secret__session_token";

/** The last four digits only. */
export function maskPhone(number: string) {
  const digits = number.replace(/\D/g, "");
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : "your number on file";
}
