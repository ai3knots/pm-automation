// The all-in-one June: one long call that can read the client's mail, files, forms and
// public listing, remember earlier calls and keep track of the one in progress. Pure,
// so screens, server and tests agree.

/** Who rang whom. */
export const CALL_DIRECTIONS = ["outbound", "inbound"] as const;
/** How the caller was shown to be the client. `admin`: a staff member stood in for them on a test call. */
export const VERIFICATION_METHODS = ["otp_email", "otp_sms", "admin"] as const;
/** Where a one-time code can be sent. */
export const CODE_CHANNELS = ["email", "sms"] as const;

/** Work too slow to finish while the caller waits, done in the background. */
export const JOB_KINDS = [
  "inspect_file",
  "compare_files",
  "look_up_listing",
  "refresh_mail",
  "refresh_forms",
] as const;
export const JOB_STATES = ["queued", "running", "done", "failed", "expired"] as const;

/** Where a client's file came from. */
export const FILE_SOURCES = ["email", "form", "version", "upload"] as const;

export type CallDirection = (typeof CALL_DIRECTIONS)[number];
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];
export type CodeChannel = (typeof CODE_CHANNELS)[number];
export type JobKind = (typeof JOB_KINDS)[number];
export type JobState = (typeof JOB_STATES)[number];
export type FileSource = (typeof FILE_SOURCES)[number];

export const CODE_RULES = {
  digits: 6,
  minutesValid: 10,
  tries: 5,
  sendsPerCall: 3,
  sendsPerDay: 5,
} as const;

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

/** The last four digits only. */
/** The call variable that carries the session token. Its prefix keeps it out of the model's sight. */
export const SESSION_TOKEN_VARIABLE = "secret__session_token";

export function maskPhone(number: string) {
  const digits = number.replace(/\D/g, "");
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : "your number on file";
}
