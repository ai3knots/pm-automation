// Client relationship health: the rating, open concerns, and when nobody should be
// offering extra services (SOP slide 26). Pure, so screens and server agree.

export const HEALTH_RATINGS = ["green", "yellow", "red"] as const;
export const CONCERN_SEVERITIES = ["minor", "major"] as const;
export const CONCERN_STATUSES = ["open", "resolved"] as const;
export const CONCERN_SOURCES = ["staff", "agent"] as const;
/** The six mandatory satisfaction checkpoints, in order. */
export const CHECKPOINTS = [
  "welcome_call",
  "editorial_review",
  "cover_approval",
  "manuscript_finalization",
  "before_publishing",
  "after_publishing",
] as const;

export type HealthRating = (typeof HEALTH_RATINGS)[number];
export type ConcernSeverity = (typeof CONCERN_SEVERITIES)[number];
export type ConcernStatus = (typeof CONCERN_STATUSES)[number];
export type ConcernSource = (typeof CONCERN_SOURCES)[number];
export type Checkpoint = (typeof CHECKPOINTS)[number];

export const HEALTH_LABELS: Record<HealthRating, string> = {
  green: "Green",
  yellow: "Yellow",
  red: "Red",
};
export const HEALTH_MEANINGS: Record<HealthRating, string> = {
  green: "Satisfied and engaged",
  yellow: "Concerns or delayed responses",
  red: "Complaint or unresolved issue",
};
export const SEVERITY_LABELS: Record<ConcernSeverity, string> = {
  minor: "Minor",
  major: "Major",
};
export const CHECKPOINT_LABELS: Record<Checkpoint, string> = {
  welcome_call: "After the welcome call",
  editorial_review: "After the editorial review",
  cover_approval: "After cover approval",
  manuscript_finalization: "After manuscript finalization",
  before_publishing: "Before publishing",
  after_publishing: "After publishing",
};

const WEIGHT: Record<HealthRating, number> = { green: 0, yellow: 1, red: 2 };

/** The least an open concern allows: a major one means Red, a minor one Yellow. */
export function concernFloor(open: { severity: ConcernSeverity }[]): HealthRating | null {
  if (open.some((c) => c.severity === "major")) return "red";
  return open.length > 0 ? "yellow" : null;
}

/**
 * The rating that applies: the worse of what a person last recorded and what the
 * open concerns require. Null means not rated, which is never read as Green.
 */
export function effectiveRating(
  recorded: HealthRating | null,
  open: { severity: ConcernSeverity }[],
): HealthRating | null {
  const floor = concernFloor(open);
  if (!recorded) return floor;
  if (!floor) return recorded;
  return WEIGHT[floor] > WEIGHT[recorded] ? floor : recorded;
}

/** Why extra services should not be offered to a client, one entry per book at fault. */
export type PitchBlock = {
  projectId: string;
  bookTitle: string;
  reason: "major_concern" | "red_rating";
};

export const PITCH_BLOCK_LABELS: Record<PitchBlock["reason"], string> = {
  major_concern: "has an open major concern",
  red_rating: "is rated Red",
};

export type ConcernDto = {
  id: string;
  projectId: string;
  summary: string;
  severity: ConcernSeverity;
  status: ConcernStatus;
  source: ConcernSource;
  raisedBy: string;
  ownerId: string | null;
  ownerName: string | null;
  createdAt: string;
  resolution: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
};

export type HealthEventDto = {
  id: string;
  rating: HealthRating;
  reason: string;
  checkpoint: Checkpoint | null;
  recordedBy: string;
  createdAt: string;
};

/** For signed-in staff only. */
export type HealthDto = {
  /** What applies now. Null: not rated. */
  rating: HealthRating | null;
  /** What a person last recorded, which open concerns may outweigh. */
  recorded: HealthEventDto | null;
  /** Open ones first, major before minor. */
  concerns: ConcernDto[];
  /** Newest first. */
  history: HealthEventDto[];
  /** Across all of this client's books. Empty means nothing stands in the way. */
  pitchBlocks: PitchBlock[];
};

export type ProjectHealthSummary = { rating: HealthRating | null; openConcerns: number };

/** An open major concern, for the person who has to deal with it. */
export type ConcernAlert = {
  id: string;
  projectId: string;
  bookTitle: string;
  summary: string;
  ownerName: string | null;
};
