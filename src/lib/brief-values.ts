// Brief answers as a form holds them, and back.
import { BRIEF_FIELDS, type BriefField } from "./brief-fields";
import type { BriefType } from "./intake";
import type { BriefDto } from "./intake-types";

export type AnswerValue = string | string[];

/** Where a question sits on the answers page, for jumping to it. */
export const answerId = (key: string) => `answer-${key}`;

function toValue(field: BriefField, answer: unknown): AnswerValue {
  if (field.kind === "choices") return (answer as string[] | undefined) ?? [];
  if (answer === undefined || answer === null) return "";
  if (field.kind === "yesno") return answer ? "yes" : "no";
  if (field.kind === "lines") return (answer as string[]).join("\n");
  return String(answer);
}

/** What the form holds as an answer, or undefined if left blank. */
function toAnswer(field: BriefField, value: AnswerValue) {
  if (Array.isArray(value)) return value.length > 0 ? value : undefined;
  const text = value.trim();
  if (text === "") return undefined;
  if (field.kind === "yesno") return text === "yes";
  if (field.kind === "number") return Number(text);
  if (field.kind === "lines") {
    // Keywords are often pasted as one comma-separated line.
    const separator = field.key === "keywords" ? /[\n,]/ : /\n/;
    return text
      .split(separator)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  return text;
}

export const toValues = (type: BriefType, answers: BriefDto["answers"] | undefined) =>
  Object.fromEntries(BRIEF_FIELDS[type].map((f) => [f.key, toValue(f, answers?.[f.key])]));

export const toAnswers = (fields: BriefField[], values: Record<string, AnswerValue>) =>
  Object.fromEntries(
    fields
      .map((f) => [f.key, toAnswer(f, values[f.key])] as const)
      .filter(([, answer]) => answer !== undefined),
  );
