// The handoff: what front sales records when a sale closes, and where each part lives.
// It extends the eleven SOP fields (the SOP is a guide, not a rule). Each field has exactly
// one home, so nothing is typed twice. Pure: no server imports, so forms and tests share it.
import type { BriefType } from "./intake";

/** The checklist the PM sees. A field with no value is missing, and a handoff cannot be accepted while any is. */
export const HANDOFF_FIELDS = [
  { key: "clientName", label: "Client Name", storedIn: "clients.name" },
  { key: "bookTitle", label: "Book Title", storedIn: "projects.book_title" },
  { key: "genre", label: "Genre", storedIn: "projects.genre" },
  {
    key: "packagePurchased",
    label: "Package Purchased",
    storedIn: "project_plans (or projects.package for older records)",
  },
  { key: "manuscriptStatus", label: "Manuscript Status", storedIn: "handoffs.manuscript_status" },
  { key: "briefForms", label: "Brief Forms Sent", storedIn: "briefs (one row per form)" },
  { key: "deadline", label: "Deadline", storedIn: "handoffs.deadline_reason, target_date" },
  { key: "deliverables", label: "Promised Deliverables", storedIn: "handoffs.deliverables_promised" },
  { key: "revisionTerms", label: "Revision Terms", storedIn: "handoffs.revision_terms" },
  { key: "promisesMade", label: "Promises Made During Sale", storedIn: "handoffs.promises" },
  { key: "paymentStatus", label: "Payment Status", storedIn: "handoffs.payment_status" },
  { key: "riskFlags", label: "Risk Flags", storedIn: "handoffs.risk_flags" },
  {
    key: "preferredCommunication",
    label: "Preferred Communication Method",
    storedIn: "clients.preferred_channel",
  },
] as const;

export type HandoffFieldKey = (typeof HANDOFF_FIELDS)[number]["key"];

/** The four brief forms, in the order front sales sees them. */
export const SALES_FORM_TYPES = [
  "cover_design",
  "editing_proofreading",
  "formatting_publishing",
  "illustration",
] as const satisfies readonly BriefType[];

/** What front sales says about each form. "Not sent" means it is not tracked. */
export const SALES_FORM_STATES = ["sent", "received", "not_sent"] as const;
export type SalesFormState = (typeof SALES_FORM_STATES)[number];
export const SALES_FORM_STATE_LABELS: Record<SalesFormState, string> = {
  sent: "Sent to the client",
  received: "Already received",
  not_sent: "Not sent",
};

export const DEADLINE_REASONS = ["gift", "event", "launch", "personal", "none"] as const;
export type DeadlineReason = (typeof DEADLINE_REASONS)[number];
export const DEADLINE_REASON_LABELS: Record<DeadlineReason, string> = {
  gift: "A gift",
  event: "An event or festival",
  launch: "A launch",
  personal: "Personal",
  none: "No deadline",
};

export const DATE_FLEXIBILITIES = ["fixed", "prefer", "flexible"] as const;
export type DateFlexibility = (typeof DATE_FLEXIBILITIES)[number];
export const DATE_FLEXIBILITY_LABELS: Record<DateFlexibility, string> = {
  fixed: "Fixed",
  prefer: "Preferred",
  flexible: "Flexible",
};

export const NEXT_MOVES = ["client", "team"] as const;
export type NextMove = (typeof NEXT_MOVES)[number];
export const NEXT_MOVE_LABELS: Record<NextMove, string> = {
  client: "The client sends the manuscript",
  team: "Our team starts",
};

export const GOALS = ["legacy", "authority", "income", "gift"] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABELS: Record<Goal, string> = {
  legacy: "A personal legacy",
  authority: "Authority in their field",
  income: "Income from sales",
  gift: "A gift for someone",
};

export const REVISION_TERMS = ["plan_default", "limited", "unlimited_verbal", "none_discussed"] as const;
export type RevisionTerms = (typeof REVISION_TERMS)[number];
export const REVISION_TERMS_LABELS: Record<RevisionTerms, string> = {
  plan_default: "As in the plan",
  limited: "A limited number, agreed with the client",
  unlimited_verbal: "Unlimited, promised verbally",
  none_discussed: "Not discussed",
};

export const PAYMENT_STATUSES = ["paid_in_full", "deposit_balance_due", "instalments"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  paid_in_full: "Paid in full",
  deposit_balance_due: "Deposit paid, balance due",
  instalments: "Paying in instalments",
};

export const DECISION_MAKERS = ["client", "co_author_family", "assistant_publisher"] as const;
export type DecisionMaker = (typeof DECISION_MAKERS)[number];
export const DECISION_MAKER_LABELS: Record<DecisionMaker, string> = {
  client: "The client alone",
  co_author_family: "With a co-author or family",
  assistant_publisher: "Through an assistant or publisher",
};

/** Internal only. Never given to a voice agent or written into anything a client reads. */
export const RISK_FLAGS = [
  "price_sensitive",
  "refund_talk",
  "past_bad_publisher",
  "unrealistic_expectations",
  "pressured_to_buy",
  "needs_reassurance",
] as const;
export type RiskFlag = (typeof RISK_FLAGS)[number];
export const RISK_FLAG_LABELS: Record<RiskFlag, string> = {
  price_sensitive: "Price sensitive",
  refund_talk: "Refund or cancellation mentioned",
  past_bad_publisher: "A bad experience with a past publisher",
  unrealistic_expectations: "Expects sales or rankings we cannot promise",
  pressured_to_buy: "May have felt pressured to buy",
  needs_reassurance: "Needs reassurance",
};

export const INTEREST_LEVELS = ["hot", "warm"] as const;
export type InterestLevel = (typeof INTEREST_LEVELS)[number];
export const INTEREST_LABELS: Record<InterestLevel, string> = { hot: "Hot", warm: "Warm" };

export type Addon = { name: string; interest: InterestLevel };

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** How a day is said aloud. */
export const WEEKDAY_NAMES: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** Suggestions for the special-requests list. Anything else may be typed. */
export const SPECIAL_REQUEST_SUGGESTIONS = [
  "Publish under a pen name",
  "A dedication page",
  "Specific cover imagery",
  "A named illustrator or narrator",
] as const;

/** Which kind of card waits for which form. A card with no entry here depends on no form. */
export const CARD_FORM: Partial<Record<string, BriefType>> = {
  cover: "cover_design",
  editorial_review: "editing_proofreading",
  proofreading: "editing_proofreading",
  formatting: "formatting_publishing",
  publishing: "formatting_publishing",
  illustrations: "illustration",
};

/** The client work each form unlocks: the reverse of CARD_FORM. */
export const FORM_CARD_TYPES: Record<BriefType, string[]> = {
  cover_design: ["cover"],
  editing_proofreading: ["editorial_review", "proofreading"],
  formatting_publishing: ["formatting", "publishing"],
  illustration: ["illustrations"],
};

/** How the work a form starts reads in a sentence: "the cover work". */
export const FORM_WORK_NAMES: Record<BriefType, string> = {
  cover_design: "cover design",
  editing_proofreading: "editing and proofreading",
  formatting_publishing: "formatting and publishing",
  illustration: "illustration",
};

/**
 * What an agent may say about a form on a call: why it matters and what it starts. Plain
 * words, and never a promise about how long the work then takes.
 */
export const FORM_FACTS: Record<BriefType, { purpose: string; unlocks: string }> = {
  cover_design: {
    purpose: "tells the designers your style, mood and ideas for the cover",
    unlocks: "the cover design work",
  },
  editing_proofreading: {
    purpose: "tells the editors about your manuscript, your goals and any worries",
    unlocks: "the editorial review and proofreading",
  },
  formatting_publishing: {
    purpose: "gives the team your formatting preferences and publishing details",
    unlocks: "formatting and publishing preparation",
  },
  illustration: {
    purpose: "describes the illustrations you would like",
    unlocks: "the illustration work",
  },
};

/** How a card of this kind reads when its form has not come back. */
export const FORM_WAIT_LABELS: Record<BriefType, string> = {
  cover_design: "Waiting for the cover form",
  editing_proofreading: "Waiting for the editing form",
  formatting_publishing: "Waiting for the formatting form",
  illustration: "Waiting for the illustration form",
};

/** The source of a handoff: filled in the app, or taken in from the Google handoff form. */
export const HANDOFF_SOURCES = ["app", "google_form"] as const;
export type HandoffSource = (typeof HANDOFF_SOURCES)[number];

/** What sales recorded when they sold something more to a client whose project is already running. */
export type UpsellAddendum = {
  /** Promised on top of what the plan includes, one per line. */
  deliverables: string[];
  /** Per brief form: sent, received or not sent. Only the forms sales spoke to are here. */
  forms: Partial<Record<BriefType, SalesFormState>>;
  targetDate: string | null;
  dateFlexibility: DateFlexibility | null;
  extrasGiven: string | null;
  notes: string | null;
  needsSignoff: boolean;
  signoffNote: string | null;
  status: "submitted" | "accepted";
  submittedById: string;
  submittedAt: string;
  acceptedById: string | null;
  acceptedAt: string | null;
};

export type UpsellAddendumDto = UpsellAddendum & {
  dealId: string;
  dealNumber: string;
  title: string;
  submittedBy: string | null;
  acceptedBy: string | null;
};
