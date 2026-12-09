// The service plans, taken from the client-facing proposals. Prices are reference
// (list) prices in US cents; what a client agreed to pay is stored on their purchase.
// A purchase copies the plan's terms, so editing this file never rewrites past sales.
import type { ClientWorkType, RevisionPolicy } from "./domain";
import type { BookFormat, BriefType, PublishingPlatform } from "./intake";

export const PLAN_CODES = [
  "publishing_global",
  "publishing_nationwide",
  "publishing_kickstarter",
  "ghostwriting_amazon",
  "marketing_gold_12m",
  "marketing_silver_6m",
  "marketing_starter",
] as const;
export const PLAN_CATEGORIES = ["publishing", "ghostwriting", "marketing"] as const;
export const PURCHASE_STATUSES = ["active", "completed", "cancelled"] as const;

export type PlanCode = (typeof PLAN_CODES)[number];
export type PlanCategory = (typeof PLAN_CATEGORIES)[number];
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, string> = {
  active: "Active",
  completed: "Completed",
  cancelled: "Cancelled",
};

/**
 * One piece of client work a plan starts with. It is created in To Do with no date,
 * for the project's PM to date. `after` names the work it normally follows: advice
 * only, shown on the card, and never a block.
 */
export type ClientWorkTemplate = {
  key: string;
  type: ClientWorkType;
  /** The name the client hears. Left out, the type's own name. */
  name?: string;
  after?: readonly string[];
};

export type PlanDefinition = {
  code: PlanCode;
  name: string;
  category: PlanCategory;
  description: string;
  listPrice: { minCents: number; maxCents: number };
  durationMonths: number | null;
  /** Null: the proposal states no revision rule. */
  revisionPolicy: RevisionPolicy | null;
  revisionRounds: number | null;
  inclusions: readonly string[];
  platforms: readonly PublishingPlatform[] | null;
  platformCount: number | null;
  formats: readonly BookFormat[];
  /** Briefs normally sent with this plan. An assumption to confirm with front sales. */
  suggestedBriefs: readonly BriefType[];
  /** The client work a purchase of this plan starts with. Empty: it creates none. */
  clientWork: readonly ClientWorkTemplate[];
  /** Publishing plans this plan may include at no charge. */
  complimentaryPlans: readonly PlanCode[];
  /** Staff-only cautions. Never shown or read to a client. */
  internalNotes: readonly string[];
  /**
   * The inclusion lines a voice agent may read out, each copied exactly from
   * `inclusions`. Add a line only once the business has approved saying it.
   */
  spokenInclusions: readonly string[];
};

const dollars = (min: number, max = min) => ({ minCents: min * 100, maxCents: max * 100 });

const ALL_FORMATS = ["ebook", "paperback", "hardcover"] as const;
const PUBLISHING_BRIEFS = ["editing_proofreading", "formatting_publishing", "cover_design"] as const;
const FIVE_PLATFORMS = ["amazon_kdp", "ingramspark", "barnes_noble", "kobo", "walmart"] as const;

const PUBLISHING_CORE = [
  "Professional editing",
  "Professional formatting to international publishing standards",
  "Typesetting: eBook, paperback and hardcover",
  "Proofreading and final revision",
  "Expert feedback on the manuscript",
  "Print-on-demand services, no limit on purchases",
  "Unlimited revisions",
  "Publication on 5 platforms",
  "Customized cover design (front, spine and back)",
  "Author profile and book profile",
  "eBook, paperback and hardcover formats",
];

const PUBLISHING_WORK: readonly ClientWorkTemplate[] = [
  { key: "editorial_review", type: "editorial_review" },
  { key: "proofreading", type: "proofreading", after: ["editorial_review"] },
  { key: "formatting", type: "formatting", after: ["editorial_review"] },
  { key: "cover", type: "cover" },
  { key: "publishing", type: "publishing", after: ["editorial_review", "cover"] },
];

// The milestone names are a first proposal for the business to review. The plan's
// unlimited revisions are rounds on each piece, so there is no piece called Revisions.
const GHOSTWRITING_WORK: readonly ClientWorkTemplate[] = [
  { key: "outline", type: "manuscript", name: "Outline" },
  { key: "chapters", type: "manuscript", name: "Chapter drafts", after: ["outline"] },
  { key: "draft", type: "manuscript", name: "Full manuscript draft", after: ["chapters"] },
  { key: "editorial_review", type: "editorial_review", after: ["draft"] },
  { key: "proofreading", type: "proofreading", after: ["editorial_review"] },
  { key: "formatting", type: "formatting", after: ["editorial_review"] },
  { key: "cover", type: "cover" },
  { key: "publishing", type: "publishing", after: ["editorial_review", "cover"] },
];

const VISIBILITY_ITEMS = [
  "Extended publishing on 15 platforms (eBook and paperback)",
  "Design optimization: banners, A/B testing, Author Central and A+ Content",
  "Google Knowledge Panel branding and optimization",
  "Social media presence setup",
  "Social media marketing and management",
  "Video trailer creation and advertising",
  "Search engine optimization",
];

export const PLAN_CATALOG: Record<PlanCode, PlanDefinition> = {
  publishing_global: {
    code: "publishing_global",
    name: "Global Publishing Plan",
    category: "publishing",
    description: "The most complete publishing plan, on 10 platforms.",
    listPrice: dollars(1799),
    durationMonths: null,
    revisionPolicy: "unlimited",
    revisionRounds: null,
    inclusions: [
      "Professional editing",
      "Professional formatting to international publishing standards",
      "Typesetting: eBook, paperback and hardcover",
      "Professional proofreading and final revision",
      "Author Central page",
      "Book profile and summary discussion",
      "Print-on-demand services, no limit on purchases",
      "Book categorization and optimization",
      "Keyword enhancement, integration and optimization",
      "Publication on 10 platforms",
      "Customized cover design (front, spine and back)",
      "eBook, paperback and hardcover formats",
      "Unlimited revisions",
      "ISBN and barcode assignment",
      "Dedicated project manager",
      "Copyright registration",
    ],
    platforms: [
      "barnes_noble",
      "amazon_kdp",
      "ingramspark",
      "google_books",
      "apple_books",
      "books_express",
      "kobo",
      "draft2digital",
      "chapters_indigo",
      "walmart",
    ],
    platformCount: 10,
    formats: ALL_FORMATS,
    suggestedBriefs: PUBLISHING_BRIEFS,
    clientWork: PUBLISHING_WORK,
    complimentaryPlans: [],
    internalNotes: [],
    spokenInclusions: [],
  },
  publishing_nationwide: {
    code: "publishing_nationwide",
    name: "Nationwide Publishing Plan",
    category: "publishing",
    description: "Full publishing on 5 platforms, with a premium ISBN.",
    listPrice: dollars(999),
    durationMonths: null,
    revisionPolicy: "unlimited",
    revisionRounds: null,
    inclusions: [...PUBLISHING_CORE, "Premium ISBN and barcode", "Dedicated project manager"],
    platforms: FIVE_PLATFORMS,
    platformCount: 5,
    formats: ALL_FORMATS,
    suggestedBriefs: PUBLISHING_BRIEFS,
    clientWork: PUBLISHING_WORK,
    complimentaryPlans: [],
    internalNotes: ["The proposal text differs from Kickstarter only in the premium ISBN."],
    spokenInclusions: [],
  },
  publishing_kickstarter: {
    code: "publishing_kickstarter",
    name: "Kickstarter Publishing Plan",
    category: "publishing",
    description: "Full publishing on 5 platforms.",
    listPrice: dollars(699),
    durationMonths: null,
    revisionPolicy: "unlimited",
    revisionRounds: null,
    inclusions: [...PUBLISHING_CORE, "ISBN and barcode", "Dedicated project manager"],
    platforms: FIVE_PLATFORMS,
    platformCount: 5,
    formats: ALL_FORMATS,
    suggestedBriefs: PUBLISHING_BRIEFS,
    clientWork: PUBLISHING_WORK,
    complimentaryPlans: [],
    internalNotes: [],
    spokenInclusions: [],
  },
  ghostwriting_amazon: {
    code: "ghostwriting_amazon",
    name: "Complete Book Creation: Ghostwriting + Amazon Publishing",
    category: "ghostwriting",
    description: "Writing, editing, design and publication on Amazon.",
    listPrice: dollars(1099),
    durationMonths: null,
    revisionPolicy: "unlimited",
    revisionRounds: null,
    inclusions: [
      "Writing, up to 70-80 pages",
      "Meetings and storyline discussions",
      "Chapter drafting and review",
      "Professional proofreading",
      "Story editing and refinement",
      "Page layout and design",
      "Formatting for eBook, paperback and hardcover",
      "Customized cover design (front, spine and back)",
      "Unlimited revisions",
      "Author Central page",
      "Publication on Amazon",
      "Print-on-demand setup",
      "Premium ISBN and barcode",
      "100% ownership rights",
      "Dedicated project manager",
    ],
    platforms: ["amazon_kdp"],
    platformCount: 1,
    formats: ALL_FORMATS,
    suggestedBriefs: ["cover_design", "formatting_publishing"],
    clientWork: GHOSTWRITING_WORK,
    complimentaryPlans: [],
    internalNotes: ["The proposal promises an outline in 2 business days and chapters in 3-4."],
    spokenInclusions: [],
  },
  marketing_gold_12m: {
    code: "marketing_gold_12m",
    name: "Gold Marketing Bundle (12 months)",
    category: "marketing",
    description: "Twelve months of marketing, advertising and PR.",
    listPrice: dollars(6000, 8000),
    durationMonths: 12,
    revisionPolicy: null,
    revisionRounds: null,
    inclusions: [
      ...VISIBILITY_ITEMS,
      "Test marketing",
      "Monthly sales reports",
      "Amazon bestseller campaign and management",
      "News features, guest posts and PR campaigns",
    ],
    platforms: null,
    platformCount: 15,
    formats: ["ebook", "paperback"],
    suggestedBriefs: [],
    clientWork: [],
    complimentaryPlans: ["publishing_nationwide", "publishing_global"],
    internalNotes: [
      "The proposal promises a guaranteed Amazon Best Seller tag. The SOP forbids that promise. Do not repeat it.",
      "The proposal cites press coverage on named news outlets. Do not repeat it unless evidenced.",
      "The proposal also offers a “Basic” publishing plan, which no publishing proposal defines.",
    ],
    spokenInclusions: [],
  },
  marketing_silver_6m: {
    code: "marketing_silver_6m",
    name: "Silver Marketing Bundle (6 months)",
    category: "marketing",
    description: "Six months of visibility marketing.",
    listPrice: dollars(4000, 6000),
    durationMonths: 6,
    revisionPolicy: null,
    revisionRounds: null,
    inclusions: VISIBILITY_ITEMS,
    platforms: null,
    platformCount: 15,
    formats: ["ebook", "paperback"],
    suggestedBriefs: [],
    clientWork: [],
    complimentaryPlans: ["publishing_global", "publishing_nationwide", "publishing_kickstarter"],
    internalNotes: ["The proposal includes publishing at no charge without naming which plan."],
    spokenInclusions: [],
  },
  marketing_starter: {
    code: "marketing_starter",
    name: "Starter Bundle: Publishing + Marketing",
    category: "marketing",
    description: "Publishing with author branding and an initial promotion.",
    listPrice: dollars(1499, 1999),
    durationMonths: null,
    revisionPolicy: null,
    revisionRounds: null,
    inclusions: [
      "Editing and proofreading",
      "Interior formatting and typesetting",
      "Custom cover design",
      "ISBN, barcode and copyright registration assistance",
      "eBook and paperback publishing on Amazon KDP, Barnes & Noble, Apple Books and Google Books",
      "Amazon Author Central setup",
      "Author bio, profile, book description, metadata, keyword and category research",
      "Setup of up to 2 social media profiles, graphics and a monthly content calendar",
      "Launch announcement, promotional posts and initial campaign planning",
    ],
    platforms: ["amazon_kdp", "barnes_noble", "apple_books", "google_books"],
    platformCount: 4,
    formats: ["ebook", "paperback"],
    suggestedBriefs: PUBLISHING_BRIEFS,
    clientWork: PUBLISHING_WORK,
    complimentaryPlans: [],
    internalNotes: [],
    spokenInclusions: [],
  },
};
