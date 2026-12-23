// What a person may change in a suggestion before approving it: its words and dates, never who
// or what it is about.
import { z } from "zod";

import type { ProposalEdit, ProposalPayload } from "../../lib/agent";
import { noteProblem } from "../../lib/ai-memory";
import { BRIEF_FIELDS } from "../../lib/brief-fields";
import { SCREEN_REASON_LABELS, screenText, sensitiveIn } from "../../lib/screen";
import { AppError } from "../errors";

/** The parts that can be edited, as they are now. Empty: approve it or reject it as it is. */
export function editableParts(payload: ProposalPayload): ProposalEdit[] {
  const line = (key: string, label: string, value: string, max = 200): ProposalEdit => ({ key, label, value, type: "line", max });
  const text = (key: string, label: string, value: string, max = 2000): ProposalEdit => ({ key, label, value, type: "text", max });
  switch (payload.kind) {
    case "email_draft":
      return [line("subject", "Subject", payload.subject), text("text", "Email", payload.text, 5000)];
    case "card_comment":
      return [text("message", "Comment", payload.message)];
    case "client_update":
      return [text("summary", "Update", payload.summary)];
    case "revision_feedback":
      return [text("feedback", "Feedback", payload.feedback)];
    case "memory_note":
      return [text("note", "Note", payload.note, 240)];
    case "task_suggestion":
      return [
        line("title", "Title", payload.title),
        text("description", "Description", payload.description),
        ...(payload.dueDate ? [{ key: "dueDate", label: "End date", value: payload.dueDate, type: "date" as const, max: 10 }] : []),
      ];
    case "scope_flag":
      return [line("title", "Title", payload.title), text("detail", "Detail", payload.detail)];
    case "health_checkpoint":
      return [text("reason", "Because", payload.reason, 1000)];
    case "client_correction":
    case "project_correction":
      return [line("value", "New value", payload.value)];
    case "brief_answer": {
      const field = BRIEF_FIELDS[payload.briefType].find((f) => f.key === payload.field);
      return typeof payload.value === "string" && !field?.options ? [text("value", "Answer", payload.value)] : [];
    }
    case "card_change": {
      const { startDate, dueDate } = payload.changes;
      const date = (key: string, label: string, value: string): ProposalEdit => ({ key, label, value, type: "date", max: 10 });
      return [
        ...(startDate ? [date("startDate", "Start date", startDate)] : []),
        ...(dueDate ? [date("dueDate", "End date", dueDate)] : []),
      ];
    }
    case "roadmap":
      return payload.items.flatMap((i): ProposalEdit[] => [
        { key: `s:${i.taskId}`, label: `${i.work}: start`, value: i.startDate, type: "date", max: 10 },
        { key: `e:${i.taskId}`, label: `${i.work}: end`, value: i.dueDate, type: "date", max: 10 },
      ]);
  }
}

/** The suggestion with a person's edits in it, or null when nothing was changed. */
export function editProposal(payload: ProposalPayload, edits: Record<string, string>): ProposalPayload | null {
  const parts = new Map(editableParts(payload).map((p) => [p.key, p]));
  const changed: Record<string, string> = {};
  for (const [key, raw] of Object.entries(edits)) {
    const part = parts.get(key);
    if (!part) throw new AppError(400, "That part of the suggestion cannot be edited");
    const value = raw.trim();
    if (value === part.value.trim()) continue;
    if (!value) throw new AppError(400, `${part.label} cannot be empty`);
    if (value.length > part.max) throw new AppError(400, `${part.label} is too long`);
    if (part.type === "date" && !z.iso.date().safeParse(value).success) throw new AppError(400, `${part.label} is not a date`);
    if (part.type === "line" && /[\r\n]/.test(value)) throw new AppError(400, `${part.label} must be one line`);
    if (sensitiveIn(value).length > 0) throw new AppError(400, `Leave private details out of the ${part.label.toLowerCase()}`);
    changed[key] = value;
  }
  if (Object.keys(changed).length === 0) return null;
  // These two reach June or the client, and the warning beside them was about the first wording.
  if (payload.kind === "memory_note" && changed.note) {
    const problem = noteProblem(changed.note);
    if (problem) throw new AppError(400, `June cannot be told that: ${problem}`);
  }
  if (payload.kind === "client_update" && changed.summary) {
    const found = screenText(changed.summary);
    if (found.length > 0) {
      throw new AppError(400, `That reads like ${found.map((r) => SCREEN_REASON_LABELS[r]).join(" and ")}. Take it out first.`);
    }
  }
  if (payload.kind === "roadmap") {
    const items = payload.items.map((i) => ({
      ...i,
      startDate: changed[`s:${i.taskId}`] ?? i.startDate,
      dueDate: changed[`e:${i.taskId}`] ?? i.dueDate,
    }));
    const wrong = items.find((i) => i.dueDate < i.startDate);
    if (wrong) throw new AppError(400, `${wrong.work} would end before it starts`);
    return { ...payload, items };
  }
  return (
    payload.kind === "card_change"
      ? { ...payload, changes: { ...payload.changes, ...changed } }
      : { ...payload, ...changed }
  ) as ProposalPayload;
}

/** What a person changed, for the agent to learn from. */
export function editsMade(before: ProposalPayload, after: ProposalPayload, chars = 400) {
  const now = new Map(editableParts(after).map((p) => [p.key, p.value]));
  return editableParts(before)
    .filter((p) => now.has(p.key) && now.get(p.key) !== p.value)
    .map((p) => ({ part: p.label, was: p.value.slice(0, chars), now: now.get(p.key)!.slice(0, chars) }));
}
