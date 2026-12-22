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
  why?: string | null;
  /** The person who added it. The agent may mark it done, but not drop or reword it. */
  byId?: string | null;
  /** When a person last ticked it off or opened it again. */
  tickedAt?: string | null;
};

export const PLAN_CHANGES = ["added", "changed", "done", "reopened", "dropped"] as const;
export type PlanChange = (typeof PLAN_CHANGES)[number];

export type BookLine = { bookId: string; line: string };

export type PmInstruction = { id: string; text: string; byId: string; at: string };

/** Something the agent asks the PM. */
export type QuestionDto = {
  id: string;
  bookId: string | null;
  question: string;
  why: string | null;
  /** Answers to pick from. Empty: only a written one. */
  options: string[];
  askedAt: string;
};

export const PLAN_LIMITS = {
  summary: 800,
  line: 240,
  books: 12,
  /** Open steps at once. */
  steps: 25,
  /** Finished steps still shown. Every change is kept in client_plan_changes. */
  finished: 10,
  step: 240,
  waiting: 10,
  questions: 6,
  options: 4,
  option: 80,
  answer: 600,
  note: 240,
  instructions: 20,
  instruction: 300,
} as const;
