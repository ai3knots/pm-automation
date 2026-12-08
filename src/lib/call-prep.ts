import type { DiscoveryKind, DiscoveryTopic } from "./agent";

/** What staff see and set about one book's calls. */
export type CallPrepDto = {
  projectId: string;
  /** Every line of the current purchases, and those a voice agent may say. */
  packageLines: string[];
  clearedLines: string[];
  concernLines: string[];
  expectationLines: string[];
  tightDeadline: boolean;
  notes: {
    id: string;
    kind: DiscoveryKind;
    topic: DiscoveryTopic;
    text: string;
    who: string;
    createdAt: string;
  }[];
  canEdit: boolean;
  canAddNotes: boolean;
};
