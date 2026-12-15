// What June and the AI may say about how the company works. Pure, so screens, server
// and tests agree.

/** Client-safe answers may be said or written to a client; staff answers only guide the AI. */
export const KNOWLEDGE_AUDIENCES = ["client_safe", "staff"] as const;
/** Only approved entries are ever used. */
export const KNOWLEDGE_STATES = ["draft", "approved", "retired"] as const;

export type KnowledgeAudience = (typeof KNOWLEDGE_AUDIENCES)[number];
export type KnowledgeState = (typeof KNOWLEDGE_STATES)[number];

export const KNOWLEDGE_LIMITS = { question: 200, answer: 1200 } as const;

export type KnowledgeEntryDto = {
  id: string;
  topic: string;
  audience: KnowledgeAudience;
  question: string;
  answer: string;
  state: KnowledgeState;
  draftedByAi: boolean;
  approvedAt: string | null;
  updatedAt: string;
};
