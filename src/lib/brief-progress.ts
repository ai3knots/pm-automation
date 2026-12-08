// How far a brief has got, and the one thing to do with it next. Pure, so it can be
// checked against the rules on the server.
import { BRIEF_FIELDS, isAnswered } from "./brief-fields";
import type { BriefType } from "./intake";
import type { BriefDto } from "./intake-types";

/** Questions that must be answered before the brief can be accepted, and are not. */
export function missingAnswers(type: BriefType, answers: BriefDto["answers"] | undefined) {
  return BRIEF_FIELDS[type].filter((f) => f.required && !isAnswered(f, answers?.[f.key]));
}

export const answeredCount = (type: BriefType, answers: BriefDto["answers"] | undefined) =>
  BRIEF_FIELDS[type].filter((f) => answers?.[f.key] !== undefined).length;

export type BriefStep =
  | { kind: "status"; status: "sent" | "submitted" | "accepted"; label: string }
  | { kind: "answers"; label: string }
  | { kind: "fill"; label: string }
  | null;

export function nextBriefStep(type: BriefType, brief: BriefDto | undefined): BriefStep {
  // A brief nobody is tracking asks for nothing.
  if (!brief) return null;
  const { status } = brief;
  const missing = missingAnswers(type, brief.answers).length;
  switch (status) {
    case "not_sent":
      return { kind: "status", status: "sent", label: "Mark as sent" };
    case "sent":
      return { kind: "status", status: "submitted", label: "Mark as submitted" };
    case "needs_information":
      return missing > 0
        ? { kind: "answers", label: "Add missing answers" }
        : { kind: "status", status: "submitted", label: "Mark as submitted" };
    case "submitted":
      return missing > 0
        ? { kind: "answers", label: "Add missing answers" }
        : { kind: "status", status: "accepted", label: "Accept brief" };
    case "accepted":
      return answeredCount(type, brief.answers) > 0 ? { kind: "fill", label: "Fill details" } : null;
    case "not_needed":
      return null;
  }
}
