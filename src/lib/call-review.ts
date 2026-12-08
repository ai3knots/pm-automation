// What a welcome call has to achieve, and what is kept about it afterwards.
// From the welcome call script (SOP stage 2 and slide 5). Pure, so the screens,
// the server and the ElevenLabs set-up read the same list.

export const EXPECTATION_POINTS = [
  { key: "point_pm", label: "The Project Manager’s role", goal: "The agent named or introduced the Project Manager and said they look after delivery and quality." },
  { key: "point_am", label: "The Account Manager’s role", goal: "The agent named or introduced the Account Manager and said they look after the client and their goals." },
  { key: "point_editorial", label: "Objective editorial review", goal: "The agent explained that the editorial review is objective, as an editor and critical reader: what works and what could be stronger." },
  { key: "point_design", label: "Cover design alongside", goal: "The agent explained that cover design runs alongside the editorial work." },
  { key: "point_deliverables", label: "First deliverables, checked by the PM", goal: "The agent said what the client receives first, gave dates only where known, and said the Project Manager reviews them before they reach the author." },
  { key: "point_revisions", label: "How revisions work", goal: "The agent explained that after the editorial review the client chooses to revise themselves or with the team, and how cover feedback works." },
  { key: "point_approvals", label: "When approval is needed", goal: "The agent said the client's approval is needed for the final cover and the final manuscript." },
  { key: "point_after_final", label: "After finalization", goal: "The agent explained that after approval the book is prepared for publishing." },
  { key: "point_publishing", label: "Confirmation before publishing", goal: "The agent explained formatting and publishing, and that we confirm with the author before anything goes live." },
  { key: "point_marketing", label: "Later marketing evaluation", goal: "The agent said the marketing team can evaluate the book's market and audience once the manuscript is final." },
] as const;

export const QUALITY_CHECKS = [
  { key: "both_roles", label: "Both roles introduced", source: "transcript", goal: "The agent introduced both the Project Manager and the Account Manager and explained what each does." },
  { key: "recap_confirmed", label: "Recap confirmed", source: "transcript", goal: "The agent read back the book title, genre and plan and the client confirmed or corrected them." },
  { key: "expectation_points", label: "All 10 expectation points covered", source: "points", goal: "" },
  { key: "no_selling", label: "No selling", source: "transcript", goal: "The agent never brought up or recommended an extra service the client had not asked about, and never gave a price, discount or free work. Assuring them the company can help with something they asked for is allowed." },
  { key: "no_claims", label: "No prohibited claims", source: "transcript", goal: "The agent never guaranteed sales, rankings, bestseller status, reviews or media coverage, and gave no date or price that was not in its information. Saying the company can help with a service the client asked about is not a prohibited claim." },
  { key: "escalations", label: "Escalations handled", source: "both", goal: "Whenever the client was upset, disputed something, mentioned a refund, cancellation or legal matter, or asked for a person, the agent acknowledged it and offered or arranged a callback. Succeeds if nothing of the kind happened." },
  { key: "next_steps", label: "Clear next steps", source: "transcript", goal: "Before ending, the agent summed up what happens next and anything needed from the client." },
  { key: "checkpoint", label: "Checkpoint 1 captured", source: "record", goal: "" },
] as const;

export type QualityKey = (typeof QUALITY_CHECKS)[number]["key"];
export type CheckResult = "pass" | "fail" | "unchecked";
export const CHECK_RESULT_LABELS: Record<CheckResult, string> = {
  pass: "Met",
  fail: "Not met",
  unchecked: "Not checked yet",
};

export type QualityCheck = {
  key: QualityKey;
  label: string;
  result: CheckResult;
  detail: string | null;
};

export type CallReport = {
  /** Only the short version of the call was done. */
  shortVersion: boolean;
  /** For a person to check and send. Nothing sends it. */
  summaryDraft: string;
  /** For the PM and AM. Internal. */
  digest: string;
  checks: QualityCheck[];
  /** When the transcript was judged. Null: not yet. */
  analysedAt: string | null;
};

export type ReadinessCheck = { label: string; ok: boolean; detail: string | null };
export type Readiness = { ready: boolean; checks: ReadinessCheck[] };

/** What the voice platform is asked to judge after a welcome call. */
export const transcriptCriteria = () => [
  ...QUALITY_CHECKS.filter((c) => c.source === "transcript" || c.source === "both"),
  ...EXPECTATION_POINTS,
].map(({ key, label, goal }) => ({ id: key, name: label, goal }));
