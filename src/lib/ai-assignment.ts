

import type { ClientWorkType } from "./domain";
import type { Department } from "./roles";

/** The department that does each kind of client work. */
const WORK_DEPARTMENT: Record<ClientWorkType, Department | null> = {
  editorial_review: "editing",
  proofreading: "editing",
  manuscript: "writing",
  cover: "cover_design",
  illustrations: "cover_design",
  formatting: "publishing",
  publishing: "publishing",
  other: null,
};

/** The department a piece of client work belongs to. Null means a person decides. */
export function departmentFor(type: ClientWorkType, title: string): Department | null {
  if (type === "other" && /\bweb\s?sites?\b/i.test(title)) return "websites";
  return WORK_DEPARTMENT[type];
}

/** The head a card would go to. */
export type Candidate = { id: string; name: string; department: Department };
