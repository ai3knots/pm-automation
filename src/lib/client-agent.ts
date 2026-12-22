// What a client's project agent remembers between runs. Only what the records cannot say
// is kept: its plan, what it waits on, its questions and the PM's standing instructions.
export const STEP_OWNERS = ["agent", "pm", "client", "team"] as const;
export type StepOwner = (typeof STEP_OWNERS)[number];

export const STEP_OWNER_LABELS: Record<StepOwner, string> = {
  agent: "Agent",
  pm: "PM",
  client: "Client",
  team: "Team",
};

export type PlanStep = {
  id: string;
  /** Null: about the client as a whole. */
  bookId: string | null;
  what: string;
  who: StepOwner;
  due: string | null;
  done: boolean;
};

export type BookLine = { bookId: string; line: string };

export type PmInstruction = { id: string; text: string; byId: string; at: string };

export const PLAN_LIMITS = {
  summary: 800,
  line: 240,
  books: 12,
  steps: 25,
  step: 240,
  waiting: 10,
  questions: 6,
  note: 240,
  instructions: 20,
  instruction: 300,
} as const;
