// The AI's reading of where a book stands: what to watch and what to do next. For the PM and
// AM only. The answer is checked against this shape before anything is stored.
import { z } from "zod";

export const BRIEFING_PROMPT_VERSION = "briefing-1";

/** On track: nothing needs a person. Watch: worth a look. Act now: something is going wrong. */
export const BRIEFING_STATUSES = ["on_track", "watch", "act_now"] as const;
export type BriefingStatus = (typeof BRIEFING_STATUSES)[number];
export const BRIEFING_STATUS_LABELS: Record<BriefingStatus, string> = {
  on_track: "On track",
  watch: "Watch",
  act_now: "Act now",
};

export const RISK_KINDS = [
  "stalled",
  "scope_creep",
  "blocker",
  "client_sentiment",
  "deadline",
  "workload",
  "other",
] as const;
export type RiskKind = (typeof RISK_KINDS)[number];
export const RISK_LABELS: Record<RiskKind, string> = {
  stalled: "Stalled",
  scope_creep: "Scope creep",
  blocker: "Blocker",
  client_sentiment: "Client mood",
  deadline: "Deadline",
  workload: "Workload",
  other: "Other",
};

export const NEXT_STEP_OWNERS = ["pm", "am", "admin", "team"] as const;
export type NextStepOwner = (typeof NEXT_STEP_OWNERS)[number];
export const NEXT_STEP_URGENCIES = ["today", "this_week", "later"] as const;
export type NextStepUrgency = (typeof NEXT_STEP_URGENCIES)[number];

const text = (max: number) => z.string().trim().min(1).max(max);

export const briefingResult = z.object({
  status: z.enum(BRIEFING_STATUSES),
  summary: text(500),
  risks: z
    .array(
      z.object({
        kind: z.enum(RISK_KINDS),
        title: text(120),
        detail: text(500),
        evidence: z.array(text(200)).min(1).max(4),
      }),
    )
    .max(6),
  nextSteps: z
    .array(
      z.object({
        title: text(140),
        detail: text(400),
        who: z.enum(NEXT_STEP_OWNERS),
        urgency: z.enum(NEXT_STEP_URGENCIES),
      }),
    )
    .max(6),
});
export type BriefingResult = z.infer<typeof briefingResult>;

/** A briefing as staff read it. */
export type BriefingDto = {
  projectId: string;
  bookTitle: string;
  status: BriefingStatus;
  summary: string;
  risks: { kind: RiskKind; title: string; detail: string }[];
  nextSteps: { title: string; detail: string; who: NextStepOwner; urgency: NextStepUrgency }[];
  updatedAt: string;
};
