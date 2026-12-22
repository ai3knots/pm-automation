

/** Who an added card goes to. Code turns this into a person; the AI never names one. */
export const CARD_OWNERS = ["pm", "am", "owner_of_related"] as const;

/** Who a card comment tags. Code resolves roles/assignments to active project readers. */
export const COMMENT_MENTIONS = ["owner", "pm", "am", "members"] as const;
export type CommentMentionTarget = (typeof COMMENT_MENTIONS)[number];

/** The most added cards the AI may make on one book in a day before a person must look. */
export const MAX_AI_CARDS_PER_DAY = 3;
/** The most comments the AI may post on one book in a day before a person must look. */
export const MAX_AI_COMMENTS_PER_DAY = 6;
/** How far ahead a date the AI sets may be. */
export const MAX_DAYS_AHEAD = 180;
