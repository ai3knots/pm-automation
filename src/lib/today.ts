// What the Today page shows about each client. Everything is read from the record.
import type { ProjectStage } from "./domain";

export type TodayClient = {
  id: string;
  name: string;
  books: { id: string; bookTitle: string; stage: ProjectStage }[];
  /** Open major concerns. */
  concerns: { id: string; projectId: string; summary: string }[];
  /** How many things wait for a person, by what they are. */
  waiting: { questions: number; emails: number; calls: number; unfiled: number; suggestions: number };
  /** The PM's own steps in the agent's plan that are due by today, latest first. */
  steps: { id: string; what: string; due: string; overdue: boolean }[];
};

/** `quiet` counts the clients with nothing waiting. */
export type TodayDto = { clients: TodayClient[]; quiet: number };

const PARTS: [keyof TodayClient["waiting"], string, string][] = [
  ["questions", "question", "questions"],
  ["emails", "email to approve", "emails to approve"],
  ["calls", "call to confirm", "calls to confirm"],
  ["unfiled", "email on no book", "emails on no book"],
  ["suggestions", "suggestion", "suggestions"],
];

/** "2 emails to approve, 1 question". Empty when nothing waits. */
export const waitingWords = (waiting: TodayClient["waiting"]) =>
  PARTS.filter(([key]) => waiting[key] > 0)
    .map(([key, one, many]) => `${waiting[key]} ${waiting[key] === 1 ? one : many}`)
    .join(", ");
