// What a voice agent may know about a project. Anything not named here stays inside.
import type { ScreenReason } from "./screen";

export type AgentContext = {
  /** The time zone used to decide what is overdue. */
  timeZone: string;
  client: { name: string };
  book: { title: string; genre: string | null };
  team: { projectManager: string | null; accountManager: string | null };
  stage: string;
  state: string;
  /** Current purchases: their names, and only the inclusion lines the business has approved. */
  plans: { name: string; included: string[] }[];
  deliverables: {
    title: string;
    status: string;
    nextMove: "client" | "team" | "nobody";
    /** YYYY-MM-DD. Null means not confirmed: the agent must not name a date. */
    dueDate: string | null;
    overdue: boolean;
    clientNextStep: string | null;
    /** Left out unless sharing round counts is switched on. */
    revisionRounds?: { used: number; allowed: number | null; unlimited: boolean };
  }[];
  recentUpdates: { occurredAt: string; summary: string }[];
  /** Promises from the sale that a PM has cleared for repeating. */
  promises: string[];
  rules: {
    /** Agents never offer or price services. */
    mayOfferServices: false;
    /** Something is wrong in this relationship: a person should take over. */
    handOverToHuman: boolean;
  };
};

/** Text kept from the agent, so staff can fix the wording. */
export type Withheld = { where: string; reasons: ScreenReason[] };

/** For signed-in staff: what the agent would get, and what was held back. */
export type AgentPreview = { context: AgentContext; withheld: Withheld[] };
