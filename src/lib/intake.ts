// Allowed values taken from the four client brief forms. Safe to use in the browser.
// Where a form offers no fixed list, the field stays free text.

export const BOOK_CATEGORIES = ["fiction", "non_fiction", "childrens"] as const;
export const BOOK_FORMATS = ["ebook", "paperback", "hardcover"] as const;

/** Every trim or illustration size on any form. Each form offers its own subset. */
export const TRIM_SIZES = [
  "5x8",
  "5.5x8.5",
  "6x9",
  "7x10",
  "8x8",
  "8x10",
  "8.25x11",
  "8.5x11",
  "8.5x11.5",
  "other",
] as const;
export const COVER_TRIM_SIZES = [
  "5x8",
  "5.5x8.5",
  "6x9",
  "7x10",
  "8x10",
  "8.5x11",
  "8.5x11.5",
] as const;
export const FORMATTING_TRIM_SIZES = ["5x8", "5.5x8.5", "6x9", "8.5x11", "other"] as const;
export const ILLUSTRATION_SIZES = ["8.25x11", "6x9", "8x8", "8x10", "8.5x11"] as const;
/** Which printed formats the illustration form says each size is available in. */
export const ILLUSTRATION_SIZE_FORMATS: Record<
  (typeof ILLUSTRATION_SIZES)[number],
  readonly ("paperback" | "hardcover")[]
> = {
  "8.25x11": ["hardcover", "paperback"],
  "6x9": ["hardcover", "paperback"],
  "8x8": ["paperback"],
  "8x10": ["paperback"],
  "8.5x11": ["paperback"],
};

/** Platforms named on the formatting form or in a plan. */
export const PUBLISHING_PLATFORMS = [
  "amazon_kdp",
  "barnes_noble",
  "google_books",
  "apple_books",
  "kobo",
  "ingramspark",
  "draft2digital",
  "walmart",
  "chapters_indigo",
  "books_express",
  // The form's "Global Publishing (more than 10 platforms)" choice.
  "global_distribution",
] as const;
export const FORMATTING_FORM_PLATFORMS = [
  "amazon_kdp",
  "barnes_noble",
  "google_books",
  "kobo",
  "ingramspark",
  "global_distribution",
] as const;

export const COVER_STYLES = [
  "picture_based",
  "text_based",
  "collage",
  "illustration",
  "religious",
  "fictional",
  "other",
] as const;

/** The editing form asks in free text and gives these as examples. */
export const EDITING_TYPES = [
  "developmental",
  "line",
  "copyediting",
  "proofreading",
  "other",
] as const;

export const BRIEF_TYPES = [
  "editing_proofreading",
  "formatting_publishing",
  "cover_design",
  "illustration",
] as const;

export const BRIEF_STATUSES = [
  "not_sent",
  "sent",
  "submitted",
  "needs_information",
  "accepted",
  "not_needed",
] as const;

/** Proposed values: the SOP asks for manuscript status but lists no options. */
export const MANUSCRIPT_STATUSES = [
  "not_yet_written",
  "partial_draft",
  "complete_unedited",
  "previously_edited",
  "final_approved",
] as const;

// "confirmed" is an accepted handoff. "submitted" is waiting for the PM; "returned" went back to sales.
export const HANDOFF_STATUSES = ["draft", "submitted", "returned", "confirmed"] as const;

export type BookCategory = (typeof BOOK_CATEGORIES)[number];
export type BookFormat = (typeof BOOK_FORMATS)[number];
export type TrimSize = (typeof TRIM_SIZES)[number];
export type PublishingPlatform = (typeof PUBLISHING_PLATFORMS)[number];
export type CoverStyle = (typeof COVER_STYLES)[number];
export type EditingType = (typeof EDITING_TYPES)[number];
export type BriefType = (typeof BRIEF_TYPES)[number];
export type BriefStatus = (typeof BRIEF_STATUSES)[number];

/** The status in words the AI cannot misread: "sent" alone looks like the client sent it back. */
export const BRIEF_STATUS_FOR_AI: Record<BriefStatus, string> = {
  not_sent: "form not sent to the client yet",
  sent: "form sent to the client, who has NOT filled it in yet; any answers here came from calls",
  submitted: "form filled in by the client",
  needs_information: "form filled in by the client, but more information is needed",
  accepted: "form filled in by the client and accepted",
  not_needed: "form not needed on this book",
};
export type ManuscriptStatus = (typeof MANUSCRIPT_STATUSES)[number];
export type HandoffStatus = (typeof HANDOFF_STATUSES)[number];

/** "5.5x8.5" to "5.5 × 8.5 in". */
export const trimSizeLabel = (size: TrimSize) =>
  size === "other" ? "Other" : `${size.replace("x", " × ")} in`;

export const BOOK_CATEGORY_LABELS: Record<BookCategory, string> = {
  fiction: "Fiction",
  non_fiction: "Non-fiction",
  childrens: "Children’s book",
};
export const BOOK_FORMAT_LABELS: Record<BookFormat, string> = {
  ebook: "eBook",
  paperback: "Paperback",
  hardcover: "Hardcover",
};
export const PUBLISHING_PLATFORM_LABELS: Record<PublishingPlatform, string> = {
  amazon_kdp: "Amazon KDP",
  barnes_noble: "Barnes & Noble",
  google_books: "Google Books",
  apple_books: "Apple Books",
  kobo: "Kobo",
  ingramspark: "IngramSpark",
  draft2digital: "Draft2Digital",
  walmart: "Walmart",
  chapters_indigo: "Chapters Indigo",
  books_express: "Books Express",
  global_distribution: "Global publishing (more than 10 platforms)",
};
export const COVER_STYLE_LABELS: Record<CoverStyle, string> = {
  picture_based: "Picture based",
  text_based: "Text based",
  collage: "Collage",
  illustration: "Illustration",
  religious: "Religious",
  fictional: "Fictional",
  other: "Other",
};
export const EDITING_TYPE_LABELS: Record<EditingType, string> = {
  developmental: "Developmental editing",
  line: "Line editing",
  copyediting: "Copyediting",
  proofreading: "Proofreading",
  other: "Other",
};
export const BRIEF_TYPE_LABELS: Record<BriefType, string> = {
  editing_proofreading: "Editing and Proofreading Brief",
  formatting_publishing: "Formatting and Publishing Brief",
  cover_design: "Book Cover Design Brief",
  illustration: "Illustrations Brief",
};
export const BRIEF_STATUS_LABELS: Record<BriefStatus, string> = {
  not_sent: "Not sent",
  sent: "Sent",
  submitted: "Submitted",
  needs_information: "Needs information",
  accepted: "Accepted",
  not_needed: "Not needed",
};
export const MANUSCRIPT_STATUS_LABELS: Record<ManuscriptStatus, string> = {
  not_yet_written: "Not yet written",
  partial_draft: "Partial draft",
  complete_unedited: "Complete, not edited",
  previously_edited: "Previously edited",
  final_approved: "Final and approved",
};
