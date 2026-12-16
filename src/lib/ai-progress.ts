// What the AI may propose to keep work moving when something new arrives (a form, an email, a
// finished call). Typed and small on purpose: it can comment & tag on existing cards, add an
// internal card, or change a card's dates or move it between To do and In progress.
import { z } from "zod";

import { sourceRef } from "./comment-sources";

export const PROGRESS_PROMPT_VERSION = "progress-3";

const date = z.iso.date();
const reasoning = {
  /** Why, in one sentence for the person who reads the log. */
  rationale: z.string().min(1).max(300),
  /** Where in the facts this came from. */
  evidence: z.array(z.string().max(200)).max(5),
};

/** Who an added card goes to. Code turns this into a person; the AI never names one. */
export const CARD_OWNERS = ["pm", "am", "owner_of_related"] as const;
export type CardOwner = (typeof CARD_OWNERS)[number];

/** Who a card comment tags. Code resolves roles/assignments to active project readers. */
export const COMMENT_MENTIONS = ["owner", "pm", "am", "members"] as const;
export type CommentMentionTarget = (typeof COMMENT_MENTIONS)[number];

export const progressAction = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("comment_card"),
    cardId: z.string().min(1).max(60),
    /** Optional root comment ID on that card to reply inside an existing thread. */
    parentCommentId: z.string().max(60).nullable().optional(),
    message: z.string().min(1).max(1200),
    mentions: z.array(z.enum(COMMENT_MENTIONS)).max(4).optional().default(["owner"]),
    sources: z.array(sourceRef).max(4).optional().default([]),
    ...reasoning,
  }),
  z.strictObject({
    type: z.literal("create_card"),
    title: z.string().min(1).max(120),
    description: z.string().min(1).max(600),
    priority: z.enum(["low", "medium", "high"]),
    estimatedHours: z.number().min(0.25).max(16),
    dueDate: date.nullable(),
    /** The client work this is part of, if any (an id from the cards list). */
    relatedCardId: z.string().max(60).nullable(),
    owner: z.enum(CARD_OWNERS),
    sources: z.array(sourceRef).max(4).optional().default([]),
    ...reasoning,
  }),
  z.strictObject({
    type: z.literal("update_card"),
    cardId: z.string().min(1).max(60),
    startDate: date.nullable().optional(),
    dueDate: date.nullable().optional(),
    stage: z.enum(["todo", "in_progress"]).optional(),
    sources: z.array(sourceRef).max(4).optional().default([]),
    ...reasoning,
  }),
  z.strictObject({ type: z.literal("none"), ...reasoning }),
]);
export type ProgressAction = z.infer<typeof progressAction>;

export const progressResult = z.strictObject({ actions: z.array(progressAction).max(4) });
export type ProgressResult = z.infer<typeof progressResult>;

/** The most added cards the AI may make on one book in a day before a person must look. */
export const MAX_AI_CARDS_PER_DAY = 3;
/** The most comments the AI may post on one book in a day before a person must look. */
export const MAX_AI_COMMENTS_PER_DAY = 6;
/** How far ahead a date the AI sets may be. */
export const MAX_DAYS_AHEAD = 180;
