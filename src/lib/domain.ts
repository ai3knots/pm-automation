// Allowed values shared by the database schema, validation and screens.
// Keep this file free of server imports so the browser can use it.
import type { ProposalAlert } from "./agent";
import type { CommentDoc } from "./comment-doc";
import type { ConcernAlert } from "./health";
import type { PackagePlanDto } from "./intake-types";
import type { LeadStatus } from "./leads";
import type { Department, StaffRole } from "./roles";
import type { TaskPriority, TaskStage } from "./task-board";

export { ROLE_LABELS, STAFF_ROLES, type StaffRole } from "./roles";

export const PROJECT_STAGES = [
  "onboarding",
  "production",
  "finalization",
  "assessment",
  "publishing",
  "published",
] as const;
export const PROJECT_STATES = ["active", "on_hold", "completed", "cancelled"] as const;

export const DELIVERABLE_TYPES = [
  "editorial_review",
  "proofreading",
  "cover",
  "illustrations",
  "formatting",
  "manuscript",
  "other",
] as const;
/** How revisions are limited. No value means not confirmed. */
export const REVISION_POLICIES = ["unlimited", "limited"] as const;
// What the old deliverables table can hold. Goes when that table does.
export const STORED_DELIVERABLE_STATUSES = [
  "not_started",
  "in_progress",
  "internal_review",
  "with_client",
  "changes_requested",
  "approved",
] as const;
/** Where client-facing work stands, as it is told. It follows from the task's stage. */
export const DELIVERABLE_STATUSES = [...STORED_DELIVERABLE_STATUSES, "on_hold"] as const;
export const WAITING_ON = ["team", "client", "nobody"] as const;
export const REVISION_ITEM_STATUSES = ["open", "done", "cancelled"] as const;
/** What happened to a version: internal review, then the client's answer. */
export const REVIEW_KINDS = [
  "submitted",
  "approved",
  "returned",
  "sent_to_client",
  "client_approved",
  "client_changes_requested",
  // Takes back a client decision that was recorded in error.
  "client_decision_withdrawn",
] as const;
/** How the client chose to handle revisions after the editorial review (SOP slide 7). */
export const REVISION_PATHS = ["author", "team_assisted"] as const;
export const COMPLIMENTARY_KINDS = ["approved", "withdrawn"] as const;
/** How the client told us. */
export const DECISION_CHANNELS = ["call", "email", "message", "meeting"] as const;
/** Statuses a person may set by hand. The others follow from review and client decisions. */
export const HAND_SET_STATUSES = ["not_started", "in_progress", "on_hold"] as const;

/** The internal quality checks on a cover, from slide 9 of the SOP. */
export const COVER_CHECKS = [
  { key: "instructionsFollowed", label: "The client’s instructions were followed" },
  { key: "fitsGenre", label: "The design fits the genre" },
  { key: "spellingCorrect", label: "Spelling is correct" },
  { key: "authorAndTitleAccurate", label: "Author and title information is accurate" },
  { key: "frontAndBackConsistent", label: "Front and back covers are consistent" },
  { key: "professionallyPublishable", label: "The design appears professionally publishable" },
] as const;
export type CoverCheckKey = (typeof COVER_CHECKS)[number]["key"];
export type CoverChecks = Record<CoverCheckKey, boolean>;
export const TIMELINE_KINDS = ["call", "email", "message", "note", "record_change"] as const;
/** The kinds a person can log. "record_change" is written by the system's own rules only. */
export const LOGGABLE_KINDS = ["call", "email", "message", "note"] as const;

export type ProjectStage = (typeof PROJECT_STAGES)[number];
export type ProjectState = (typeof PROJECT_STATES)[number];
export type DeliverableType = (typeof DELIVERABLE_TYPES)[number];
export type RevisionPolicy = (typeof REVISION_POLICIES)[number];

export const REVISION_POLICY_LABELS: Record<RevisionPolicy, string> = {
  unlimited: "Unlimited",
  limited: "A set number",
};

/** "Not confirmed", "Unlimited", "None included" or the number of rounds. */
export function describeRevisions(policy: RevisionPolicy | null, rounds: number | null) {
  if (policy === "unlimited") return "Unlimited";
  if (policy === null || rounds === null) return "Not confirmed";
  return rounds === 0 ? "None included" : String(rounds);
}
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];
export type WaitingOn = (typeof WAITING_ON)[number];
export type TimelineKind = (typeof TIMELINE_KINDS)[number];
export type RevisionItemStatus = (typeof REVISION_ITEM_STATUSES)[number];
export type ReviewKind = (typeof REVIEW_KINDS)[number];
export type DecisionChannel = (typeof DECISION_CHANNELS)[number];
export type RevisionPath = (typeof REVISION_PATHS)[number];

export const REVISION_PATH_LABELS: Record<RevisionPath, string> = {
  author: "Author revisions",
  team_assisted: "Team-assisted revisions",
};

/** Revision rounds used on one deliverable, against what covers it. */
export type RoundSummary = {
  used: number;
  policy: RevisionPolicy | null;
  /** The number included, when the policy is "limited". */
  allowed: number | null;
  /** Which purchase the allowance comes from. Null: not confirmed. */
  source: string | null;
  /** Rounds beyond the allowance that have not been approved as complimentary. */
  over: number;
};

/** "2 of 3 used", "1 used, none included", "4 used, unlimited" and so on. */
export function describeRounds({ used, policy, allowed }: RoundSummary) {
  if (policy === "unlimited") return `${used} used, unlimited`;
  if (policy === "limited" && allowed !== null) {
    return allowed === 0 ? `${used} used, none included` : `${used} of ${allowed} used`;
  }
  return `${used} used, allowance not confirmed`;
}
/** Where the current version stands. Null: not yet submitted. */
export type ReviewState =
  | "awaiting_review"
  | "ready_to_send"
  | "returned"
  | "sent"
  | "client_approved"
  | "client_changes"
  | "lapsed";

export const DECISION_CHANNEL_LABELS: Record<DecisionChannel, string> = {
  call: "Phone call",
  email: "Email",
  message: "Message",
  meeting: "Meeting",
};

export const REVIEW_KIND_LABELS: Record<ReviewKind, string> = {
  submitted: "Submitted for review",
  approved: "Approved internally",
  returned: "Returned to the team",
  sent_to_client: "Sent to the client",
  client_approved: "Client approved",
  client_changes_requested: "Client asked for changes",
  client_decision_withdrawn: "Client decision withdrawn",
};
export const REVIEW_STATE_LABELS: Record<ReviewState, string> = {
  awaiting_review: "Awaiting internal review",
  ready_to_send: "Approved, not yet sent",
  returned: "Returned, needs a new version",
  sent: "Sent to the client",
  client_approved: "Approved by the client",
  client_changes: "Client asked for changes, needs a new version",
  lapsed: "Approval no longer applies",
};

export const REVISION_ITEM_STATUS_LABELS: Record<RevisionItemStatus, string> = {
  open: "Open",
  done: "Done",
  cancelled: "Cancelled",
};

export const DELIVERABLE_TYPE_LABELS: Record<DeliverableType, string> = {
  editorial_review: "Editorial review",
  proofreading: "Proofreading",
  cover: "Cover",
  illustrations: "Illustrations",
  formatting: "Formatting",
  manuscript: "Manuscript",
  other: "Other",
};

/** "Cover v2", "Illustrations: Chapter art v1", or for "other" just its name. */
export function deliverableTitle(d: { type: DeliverableType; name: string | null; version: number }) {
  const type = DELIVERABLE_TYPE_LABELS[d.type];
  const title = !d.name ? type : d.type === "other" ? d.name : `${type}: ${d.name}`;
  return `${title} v${d.version}`;
}

const ORDINALS = ["second", "third", "fourth", "fifth"];

/** The same work as said to a client: "Cover design", not "Cover v1". */
export function spokenTitle(d: { type: DeliverableType; name: string | null; version: number }) {
  const kind =
    d.type === "cover" ? "Cover design" : d.type === "other" ? "Other work" : DELIVERABLE_TYPE_LABELS[d.type];
  const title = !d.name ? kind : d.type === "other" ? d.name : `${kind}: ${d.name}`;
  // A first version is just the work; a later one is worth saying.
  if (d.version < 2) return title;
  const which = ORDINALS[d.version - 2];
  return which ? `${title}, ${which} version` : `${title}, version ${d.version}`;
}

export const DELIVERABLE_STATUS_LABELS: Record<DeliverableStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  internal_review: "Internal review",
  with_client: "With client",
  changes_requested: "Changes requested",
  approved: "Approved",
  on_hold: "On hold",
};

export const WAITING_ON_LABELS: Record<WaitingOn, string> = {
  team: "Team",
  client: "Client",
  nobody: "Nobody",
};

export const TIMELINE_KIND_LABELS: Record<TimelineKind, string> = {
  call: "Call",
  email: "Email",
  message: "Message",
  note: "Note",
  record_change: "Record change",
};

export const STAGE_LABELS: Record<ProjectStage, string> = {
  onboarding: "Onboarding",
  production: "Production",
  finalization: "Finalization",
  assessment: "Assessment",
  publishing: "Publishing",
  published: "Published",
};

export const STATE_LABELS: Record<ProjectState, string> = {
  active: "In progress",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** The pictures and colours a project can be told apart by. None is red, which means trouble. */
export const PROJECT_ICONS = [
  "book",
  "feather",
  "leaf",
  "compass",
  "heart",
  "star",
  "moon",
  "mountain",
  "globe",
  "sparkles",
  "school",
  "paw",
] as const;
export type ProjectIcon = (typeof PROJECT_ICONS)[number];

export const PROJECT_ICON_LABELS: Record<ProjectIcon, string> = {
  book: "Book",
  feather: "Feather",
  leaf: "Leaf",
  compass: "Compass",
  heart: "Heart",
  star: "Star",
  moon: "Moon",
  mountain: "Mountain",
  globe: "Globe",
  sparkles: "Sparkles",
  school: "School",
  paw: "Paw print",
};

export const PROJECT_COLORS = ["blue", "violet", "plum", "teal", "brown", "slate"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

export const PROJECT_COLOR_LABELS: Record<ProjectColor, string> = {
  blue: "Blue",
  violet: "Violet",
  plum: "Plum",
  teal: "Teal",
  brown: "Brown",
  slate: "Slate",
};

export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 30;

/** "Memoir, US launch" as separate tags: trimmed, and each one once whatever its capitals. */
export function parseTags(text: string) {
  const tags = text.split(",").map((tag) => tag.trim().replace(/\s+/g, " "));
  return uniqueTags(tags);
}

export function uniqueTags(tags: string[]) {
  const seen = new Map<string, string>();
  for (const tag of tags) {
    if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  }
  return [...seen.values()];
}

export const MIN_PASSWORD_LENGTH = 12;

export type StaffDto = {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  isActive: boolean;
};

/** An entry in the staff list. */
export type StaffRecordDto = StaffDto & {
  /** Recorded for employees and production members only. */
  department: Department | null;
  /** The head they report to. */
  reportsToId: string | null;
};

/** A lead while open; a client once closed (paid). One record either way. */
export type LeadDto = {
  /** Set while the voice agent must not call them. */
  doNotCall: boolean;
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  preferredChannel: string | null;
  timeZone: string | null;
  notes: string | null;
  ownerId: string | null;
  ownerName: string | null;
  status: LeadStatus;
  closedAt: string | null;
  closedByName: string | null;
  updatedAt: string;
};

export type LeadEventDto = { id: string; who: string; summary: string; at: string };

export type ProjectDto = {
  /** When the client hopes to have the book, and why. Not our end date. */
  clientTargetDate: string | null;
  clientTargetReason: string | null;
  id: string;
  clientId: string;
  clientName: string;
  bookTitle: string;
  genre: string | null;
  package: string | null;
  /** Package inclusions. Null means not confirmed; zero rounds means none. */
  revisionPolicy: RevisionPolicy | null;
  /** Set only when the policy is "limited". */
  revisionRounds: number | null;
  platforms: string | null;
  inclusions: string | null;
  pmId: string | null;
  pmName: string | null;
  /** The primary account manager: who agents introduce, and who approves free work. */
  amId: string | null;
  amName: string | null;
  /** Other account managers on the project, by name. */
  additionalAms: { id: string; name: string }[];
  stage: ProjectStage;
  state: ProjectState;
  icon: ProjectIcon;
  color: ProjectColor;
  /** Project lead: whoever created it. Null if that is not recorded. */
  createdById: string | null;
  createdByName: string | null;
  /** YYYY-MM-DD. Planning dates, not promises to the client. */
  startDate: string | null;
  endDate: string | null;
  description: string | null;
  tags: string[];
  /** US cents. */
  budgetCents: number | null;
  estimatedHours: number | null;
  updatedAt: string;
};

/** The PM or one of the account managers. */
export function isOnAccountTeam(
  project: Pick<ProjectDto, "pmId" | "amId" | "additionalAms">,
  staffId: string,
) {
  return (
    project.pmId === staffId ||
    project.amId === staffId ||
    project.additionalAms.some((person) => person.id === staffId)
  );
}

/**
 * What project status says about the project itself. Status must stay safe to read
 * to a client, so budget, hours, description, tags and planning dates are not in it.
 */
export type StatusProjectDto = Pick<
  ProjectDto,
  | "id"
  | "clientId"
  | "clientName"
  | "bookTitle"
  | "genre"
  | "package"
  | "revisionPolicy"
  | "revisionRounds"
  | "platforms"
  | "inclusions"
  | "pmId"
  | "pmName"
  | "amId"
  | "amName"
  | "stage"
  | "state"
  | "updatedAt"
>;

/** What may be told to the client. Project status uses only this. */
export type DeliverableDto = {
  id: string;
  projectId: string;
  type: DeliverableType;
  /** Tells apart deliverables of one type. Required for "other". */
  name: string | null;
  version: number;
  status: DeliverableStatus;
  waitingOn: WaitingOn;
  /** Who has the next move. Null if nobody, or no one is assigned. */
  ownerName: string | null;
  /** YYYY-MM-DD. Null means not recorded. */
  waitingSince: string | null;
  /** YYYY-MM-DD. Null means not confirmed. */
  dueDate: string | null;
  clientNextStep: string | null;
  /** Calculated when read, never stored. */
  overdue: boolean;
};

/** For signed-in staff only. */
export type StaffDeliverableDto = DeliverableDto & {
  ownerId: string | null;
  internalNextStep: string | null;
  archived: boolean;
  review: ReviewState | null;
  /** The purchase chosen to cover it. Null: worked out from the project. */
  planId: string | null;
  revisionPath: RevisionPath | null;
  rounds: RoundSummary;
};

export type ComplimentaryDto = {
  id: string;
  note: string;
  approvedBy: string;
  approvedAt: string;
};

export type RevisionRoundDto = {
  /** The client's change request that this round is. */
  eventId: string;
  round: number;
  versionNumber: number;
  saidAt: string;
  channel: DecisionChannel;
  items: { id: string; description: string; status: RevisionItemStatus }[];
  beyondAllowance: boolean;
  complimentary: ComplimentaryDto | null;
};

export type RevisionsDto = {
  summary: RoundSummary;
  /** Oldest first. */
  rounds: RevisionRoundDto[];
  /** Complimentary work that is not tied to a standing round. */
  otherComplimentary: ComplimentaryDto[];
  /** The project's AM or an admin. */
  canApproveComplimentary: boolean;
  /** Only an editorial review that has reached the client has a path to choose. */
  canChoosePath: boolean;
  path: RevisionPath | null;
};

export type OverAllowanceItem = {
  deliverableId: string;
  projectId: string;
  bookTitle: string;
  title: string;
  rounds: RoundSummary;
};

export type ReviewEventDto = {
  id: string;
  kind: ReviewKind;
  actorName: string;
  createdAt: string;
  comment: string | null;
  checks: CoverChecks | null;
  /** Why a cover was approved without passing every check. */
  overrideReason: string | null;
  /** For a client decision: how they told us, and when they did. */
  channel: DecisionChannel | null;
  saidAt: string | null;
  /** The person who approved had also started the version. */
  ownWork: boolean;
};

export type ReviewQueueItem = {
  deliverableId: string;
  projectId: string;
  bookTitle: string;
  title: string;
  state: "awaiting_review" | "ready_to_send";
  /** YYYY-MM-DD. */
  dueDate: string | null;
};

/** For signed-in staff only. */
export type VersionDto = {
  id: string;
  number: number;
  note: string | null;
  fileUrl: string | null;
  /** Null for a version that existed before history was kept. */
  createdByName: string | null;
  createdAt: string;
  current: boolean;
  /** Oldest first. */
  events: ReviewEventDto[];
  /** Once approved or returned, the note and file link no longer change. */
  fixed: boolean;
};

export type PersonRef = { id: string; name: string };

/** A task card. For signed-in staff on the project only: cards are internal. */
export type TaskDto = {
  id: string;
  projectId: string;
  bookTitle: string;
  title: string;
  description: string | null;
  stage: TaskStage;
  priority: TaskPriority;
  estimatedHours: number;
  startDate: string | null;
  /** The card's end date. */
  dueDate: string | null;
  ownerId: string;
  ownerName: string;
  /** By name. The owner is not repeated here. */
  members: PersonRef[];
  /** A piece of client work this goes towards. The card changes nothing about it. */
  relatedTaskId: string | null;
  /** Set when the card itself is client work. */
  client: ClientCardDto | null;
  /** Null for cards a voice agent made, and ones from before this was recorded. */
  createdByName: string | null;
  /** Made by a voice agent on a call, so it may carry what the client said. */
  fromCall: boolean;
  createdAt: string;
  overdue: boolean;
};

/**
 * What a client-facing card shows on a board, and what its gates are decided
 * from. Nothing the client or a reviewer said is here.
 */
export type ClientCardDto = {
  type: DeliverableType;
  version: number;
  /** Where the current version stands. */
  review: ReviewState | null;
  canSubmit: boolean;
  /** Where it goes back to from On Hold or Cancelled. */
  resumeStage: TaskStage | null;
  pmId: string | null;
  /** Rounds against the allowance, when over it. Account management only. */
  overAllowance: string | null;
  /** What the client is told next, and the purchase covering it. Account management only. */
  told: { nextStep: string | null; planId: string | null } | null;
};

/** What this person may choose from when writing a card on one project. */
export type CardOptionsDto = {
  canCreate: boolean;
  /** Who may own a card they make or edit. */
  owners: PersonRef[];
  /** Whom they may add to a card they own. */
  members: PersonRef[];
  /** Client work a card may be part of. */
  clientTasks: { id: string; title: string }[];
  canAddClientWork: boolean;
};

/**
 * A project as someone limited to task work sees it. Built field by field: never
 * the budget, prices, the client's contact details, concerns, health, briefs, the
 * handoff or the timeline.
 */
export type TaskProjectDto = {
  id: string;
  bookTitle: string;
  icon: ProjectIcon;
  color: ProjectColor;
  description: string | null;
  tags: string[];
  startDate: string | null;
  endDate: string | null;
  estimatedHours: number | null;
  stage: ProjectStage;
  state: ProjectState;
  pmName: string | null;
  /** The primary account manager first. */
  amNames: string[];
  clientWork: CardDeliverableDto[];
};

/** Client work as someone not working on it sees it: what, how far, and when it is due. */
export type CardDeliverableDto = {
  id: string;
  title: string;
  status: DeliverableStatus;
  dueDate: string | null;
  overdue: boolean;
  archived: boolean;
};

export type TaskBoardDto = {
  project: TaskProjectDto;
  tasks: TaskDto[];
  /** Everyone who owns or is on one of these cards, with their departments, for filtering. */
  people: (PersonRef & { departments: Department[] })[];
  options: CardOptionsDto;
};

/** Something recorded about a card. */
export type ActivityDto = { id: string; at: string; who: string; summary: string };

export type CommentDto = {
  id: string;
  at: string;
  authorName: string;
  body: CommentDoc;
  canDelete: boolean;
};

export type AttachmentDto = {
  id: string;
  /** The comment it was added with, if any. */
  commentId: string | null;
  name: string;
  /** Its extension, such as PDF. */
  kind: string;
  sizeBytes: number;
  at: string;
  uploadedBy: string;
  canRemove: boolean;
};

/** Someone called on me in a comment. */
export type MentionDto = {
  commentId: string;
  taskId: string;
  projectId: string;
  taskTitle: string;
  bookTitle: string;
  authorName: string;
  /** The day it was written, in the business time zone. */
  day: string;
  excerpt: string;
};

export type CardPageDto = {
  task: TaskDto;
  project: { id: string; bookTitle: string };
  /** The client work this card is part of, as it really stands. */
  partOf: CardDeliverableDto | null;
  /** Newest first. */
  activity: ActivityDto[];
  /** Oldest first. */
  comments: CommentDto[];
  /** Every file on the card, those added with comments too. Oldest first. */
  attachments: AttachmentDto[];
  /** Who else may read this card, and so may be mentioned on it. */
  mentionable: PersonRef[];
  options: CardOptionsDto;
  timeZone: string;
};

/** A project whose board someone limited to task work is on. */
export type MyBoardDto = {
  id: string;
  bookTitle: string;
  icon: ProjectIcon;
  color: ProjectColor;
  state: ProjectState;
  openCards: number;
};

export type WorkProjectDto = {
  project: ProjectDto;
  bottleneck: StaffDeliverableDto | null;
  otherBlockers: number;
  openTasks: number;
};

/** Something that is overdue or due today. */
export type AttentionItem = {
  kind: "task" | "deliverable";
  id: string;
  projectId: string;
  bookTitle: string;
  title: string;
  /** Who has the next move. */
  who: string | null;
  dueDate: string;
  overdue: boolean;
  /** For a task: whether this person may mark it completed. */
  canFinish: boolean;
};

export type MyTaskDto = TaskDto & { canFinish: boolean };

export type MyWorkDto = {
  /** Open major concerns on my books, or given to me. */
  concerns: ConcernAlert[];
  /** My books with voice agent suggestions to check. */
  proposals: ProposalAlert[];
  /** Deliverables past their revision allowance, for the PM, AM or an admin. */
  overAllowance: OverAllowanceItem[];
  /** Versions I can approve, and approved ones not yet sent. */
  reviews: ReviewQueueItem[];
  /** Overdue and due today, oldest first. */
  attention: AttentionItem[];
  /** Most urgent first. */
  projects: WorkProjectDto[];
  /** Unfinished cards I own or am a member of, most urgent first. */
  tasks: MyTaskDto[];
  /** For someone limited to task work: the projects they are on. */
  boards: MyBoardDto[];
  /** Comments that call on me and that I have not set aside, newest first. */
  mentions: MentionDto[];
  today: string;
};

export type TimelineEntryDto = {
  id: string;
  occurredAt: string;
  recordedAt: string;
  recordedBy: string;
  kind: TimelineKind;
  summary: string;
  clientSafe: boolean;
  /** The task card this is about, if it is about one. */
  taskId: string | null;
  correctsEntryId: string | null;
  /** Set when a later entry corrects this one. */
  correctedById: string | null;
};

/** The answer to "where is this book, and what happens next?" */
export type ProjectStatusDto = {
  project: StatusProjectDto;
  deliverables: DeliverableDto[];
  /**
   * Current purchases. When there are any, they are the package, and the
   * hand-entered package fields on `project` are left empty.
   */
  plans: PackagePlanDto[];
  /** The most urgent thing someone is waiting on. */
  bottleneck: DeliverableDto | null;
  /** Newest first. Only client-safe entries that have not been corrected. */
  recentClientSafeEntries: Pick<TimelineEntryDto, "id" | "occurredAt" | "kind" | "summary">[];
  lastUpdatedAt: string;
  /** The time zone used to decide what is overdue and to show times. */
  timeZone: string;
};
