// What the API returns for purchases, briefs, book details and the handoff.
import type { PlanCategory, PlanCode, PurchaseStatus } from "./catalog";
import type { RevisionPolicy } from "./domain";
import type { HandoffFieldKey } from "./handoff";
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

/** The part of a purchase a client may hear about. No prices. */
export type PackagePlanDto = {
  id: string;
  name: string;
  status: PurchaseStatus;
  revisionPolicy: RevisionPolicy | null;
  revisionRounds: number | null;
  inclusions: string[];
  platforms: PublishingPlatform[] | null;
  platformCount: number | null;
  startsOn: string | null;
  endsOn: string | null;
};

/** For signed-in staff only. */
export type PlanDto = PackagePlanDto & {
  planCode: PlanCode;
  category: PlanCategory;
  listPriceMinCents: number;
  listPriceMaxCents: number;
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
    updatedAt: string;
  } | null;
  /** The eleven SOP fields, in order. Null means still missing. */
  fields: { key: HandoffFieldKey; label: string; value: string | null }[];
  missing: string[];
};
