// What the API returns for purchases, briefs, book details and the handoff.
import type { PlanCategory, PlanCode, PurchaseStatus } from "./catalog";
import type {
  Addon,
  DateFlexibility,
  DeadlineReason,
  DecisionMaker,
  Goal,
  HandoffFieldKey,
  HandoffSource,
  NextMove,
  PaymentStatus,
  RevisionTerms,
  RiskFlag,
  SalesFormState,
  Weekday,
} from "./handoff";
import type {
  BookCategory,
  BookFormat,
  BriefStatus,
  BriefType,
  HandoffStatus,
  ManuscriptStatus,
  PublishingPlatform,
  TrimSize,
} from "./intake";

/** A Google Form submission on a project. Locked answers are named, never included. */
export type FormResponseDto = {
  id: string;
  type: BriefType;
  submittedAt: string;
  answers: { question: string; values: string[] }[];
  unread: string[];
  privateQuestions: string[];
  /** Whether this person may open the locked answers. */
  canOpen: boolean;
};

/** The part of a purchase a client may hear about. No prices. */
export type PackagePlanDto = {
  id: string;
  name: string;
  status: PurchaseStatus;
  inclusions: string[];
  platforms: PublishingPlatform[] | null;
  platformCount: number | null;
  startsOn: string | null;
  endsOn: string | null;
};

/** For signed-in staff only. */
export type PlanDto = PackagePlanDto & {
  planCode: PlanCode | null;
  category: PlanCategory;
  listPriceMinCents: number | null;
  listPriceMaxCents: number | null;
  agreedPriceCents: number | null;
  includedWithId: string | null;
};

export type BriefDto = {
  type: BriefType;
  status: BriefStatus;
  sentOn: string | null;
  submittedOn: string | null;
  answers: Record<string, unknown> | null;
};

export type BookDetailsDto = {
  subtitle: string | null;
  authorName: string | null;
  contributors: string | null;
  category: BookCategory | null;
  description: string | null;
  keywords: string[] | null;
  publishingCategories: string[] | null;
  formats: BookFormat[] | null;
  platforms: PublishingPlatform[] | null;
  trimSizes: TrimSize[] | null;
  trimSizeOther: string | null;
  isbnEbook: string | null;
  isbnPaperback: string | null;
  isbnHardcover: string | null;
  imprintName: string | null;
  ebookPriceCents: number | null;
  paperbackPriceCents: number | null;
  hardcoverPriceCents: number | null;
  ownsPublishingRights: boolean | null;
};

/** What copying a brief into the book details would do, or has done. */
export type BriefFillDto = {
  /** Empty book details that the brief can answer. */
  fill: { field: string; label: string; value: string }[];
  /** Where the brief disagrees with what is recorded. Never overwritten. */
  differs: { label: string; recorded: string; brief: string }[];
  /** Answers that have to be typed by hand, and why. */
  byHand: { label: string; brief: string; reason: string }[];
};

export type HandoffDto = {
  projectId: string;
  status: HandoffStatus;
  confirmedBy: string | null;
  confirmedAt: string | null;
  details: {
    manuscriptStatus: ManuscriptStatus | null;
    manuscriptWordCount: number | null;
    manuscriptNotes: string | null;
    clientExpectations: string | null;
    promises: string[] | null;
    futureRequirements: string[] | null;
    welcomeCallAt: string | null;
    targetDate: string | null;
    deadlineReason: DeadlineReason | null;
    dateFlexibility: DateFlexibility | null;
    manuscriptArrivesOn: string | null;
    manuscriptNextMove: NextMove | null;
    goal: Goal | null;
    successNote: string | null;
    revisionTerms: RevisionTerms | null;
    deliverablesPromised: string[] | null;
    extrasGiven: string | null;
    addons: Addon[] | null;
    paymentStatus: PaymentStatus | null;
    workMayStartUnpaid: boolean | null;
    decisionMaker: DecisionMaker | null;
    decisionMakerNote: string | null;
    contactDays: Weekday[] | null;
    contactHours: string | null;
    language: string | null;
    /** Internal only. Never given to a voice agent or written into anything a client reads. */
    riskFlags: RiskFlag[] | null;
    riskNote: string | null;
    needsSignoff: boolean | null;
    signoffNote: string | null;
    comparables: string | null;
    specialRequests: string[] | null;
    updatedAt: string;
  } | null;
  source: HandoffSource;
  dealId: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  /** Why the PM sent it back. Cleared when sales submits it again. */
  returnedReason: string | null;
  /** What the PM accepted with still to settle. */
  openItems: string[];
  /** What front sales said about each brief form. Null: nobody has said. */
  forms: Record<BriefType, SalesFormState | null>;
  /** Plan-based warnings for the PM. None of them stops a handoff being accepted. */
  checks: string[];
  /** Promises a PM has cleared for a voice agent to repeat. Editing the handoff clears them. */
  spokenPromises: string[];
  /** Whether the PM has said, for every promise, if a voice agent may repeat it. */
  promisesDecided: boolean;
  /** The eleven SOP fields, in order. Null means still missing. */
  fields: { key: HandoffFieldKey; label: string; value: string | null }[];
  missing: string[];
};
