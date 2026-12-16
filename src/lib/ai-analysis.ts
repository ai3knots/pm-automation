// What the AI is asked to find in a new book's handoff and briefs, and the shape it must
// answer in. The answer is checked against this before anything is stored, and it is only
// ever turned into suggestions for a person to approve.
import { z } from "zod";

import { sourceRef } from "./comment-sources";

export const ANALYSIS_PROMPT_VERSION = "analysis-3";

/** What a flag is about. */
export const FLAG_KINDS = [
  "ambiguity",
  "contradiction",
  "scope_mismatch",
  "special_request",
  "risk",
] as const;
export type FlagKind = (typeof FLAG_KINDS)[number];

export const FLAG_LABELS: Record<FlagKind, string> = {
  ambiguity: "Unclear",
  contradiction: "Does not agree",
  scope_mismatch: "May be outside the plan",
  special_request: "Special request",
  risk: "Risk",
};

export const FLAG_SEVERITIES = ["low", "medium", "high"] as const;
export type FlagSeverity = (typeof FLAG_SEVERITIES)[number];

/** Most of each kind a single analysis may suggest. A longer list is not read. */
export const MAX_FLAGS = 6;
export const MAX_TASKS = 6;

const text = (max: number) => z.string().trim().min(1).max(max);
/** Where it came from, such as "Handoff: promises" or "Cover brief: style". */
const evidence = z.array(text(200)).min(1).max(4);

export const analysisResult = z.object({
  summary: text(600),
  flags: z
    .array(
      z.object({
        kind: z.enum(FLAG_KINDS),
        title: text(120),
        detail: text(600),
        evidence,
        severity: z.enum(FLAG_SEVERITIES),
      }),
    )
    .max(MAX_FLAGS),
  suggestedTasks: z
    .array(
      z.object({
        title: text(120),
        description: text(600),
        reason: text(300),
        evidence,
        // Never urgent: only a person decides that.
        priority: z.enum(FLAG_SEVERITIES),
      }),
    )
    .max(MAX_TASKS),
  suggestedComments: z
    .array(
      z.object({
        cardId: text(60),
        message: text(1200),
        reason: text(300),
        evidence,
        mentions: z.array(z.enum(["owner", "pm", "am", "members"])).max(4).optional().default(["owner"]),
        sources: z.array(sourceRef).max(4).optional().default([]),
      }),
    )
    .max(MAX_TASKS)
    .optional()
    .default([]),
});

export type AnalysisResult = z.infer<typeof analysisResult>;
