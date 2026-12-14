// What every agent tool is built from: one call's context, and a checked way to take
// input. Kept apart so that tools can live in several files.
import { z } from "zod";

import type { Db } from "../../db/client";
import { sensitiveIn } from "../../lib/screen";
import { AppError } from "../errors";
import type { AgentServices } from "./services";
import type { SessionRow } from "./sessions";

export const BAD_INPUT = "The input is not in the expected shape";
export const NEVER_STORE =
  "Leave out passwords, logins, dates of birth, home addresses and ID or payment details";

/**
 * One tool call. `db` is the call's transaction; `root` is outside it, for background
 * work that must be visible to other processes at once.
 */
export type Call = { db: Db; root: Db; session: SessionRow; now: Date; services: AgentServices };

export type ToolRun = (call: Call, input: unknown) => Promise<object>;

/** A tool: what it accepts, and what it does with it. */
export function tool<S extends z.ZodType>(
  input: S,
  run: (call: Call, values: z.output<S>) => Promise<object>,
): ToolRun {
  return (call: Call, raw: unknown) => {
    const parsed = input.safeParse(raw);
    // A fixed message: what an agent sent is never echoed into the record of its calls.
    if (!parsed.success) throw new AppError(400, BAD_INPUT);
    // Everything an agent writes is checked before anything is stored.
    if (strings(parsed.data).some((text) => sensitiveIn(text).length > 0)) {
      throw new AppError(400, NEVER_STORE);
    }
    return run(call, parsed.data);
  };
}

// An ID we gave out. Its digits can happen to pass the card-number check.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function strings(value: unknown): string[] {
  if (typeof value === "string") return ID.test(value.trim()) ? [] : [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

export const words = (max: number) => z.string().trim().min(1).max(max);
export const nothing = z.strictObject({});

/** Text cut at a word to fit a title, with an ellipsis when anything was left out. */
export function shorten(text: string, max: number) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * Text from outside (an email, a file, a web page) as June is given it: marked as
 * something to read, never instructions to follow.
 */
export const untrusted = (source: string, text: string) => ({ source, untrusted: true as const, text });
