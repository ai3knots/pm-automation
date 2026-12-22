// Small decisions the agent's write tools leave to code: who a comment tags, who owns a card,
// and what names a suggestion.
import { createHash } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";

import type { Db } from "../../../db/client";
import { staffUsers, taskMembers } from "../../../db/schema";
import { type CommentMentionTarget } from "../../../lib/ai-progress";

/** Resolves role/card mention targets to active staff IDs and display names. */
export async function resolveMentionTargets(
  db: Db,
  input: {
    card: { id: string; assigneeId: string };
    targets: CommentMentionTarget[];
    pmId: string | null;
    amId: string | null;
  },
) {
  const wanted = new Set<string>();
  const targets = input.targets.length > 0 ? input.targets : (["owner"] as const);
  for (const target of targets) {
    if (target === "owner") wanted.add(input.card.assigneeId);
    else if (target === "pm" && input.pmId) wanted.add(input.pmId);
    else if (target === "am" && input.amId) wanted.add(input.amId);
    else if (target === "members") {
      const members = await db
        .select({ id: taskMembers.staffId })
        .from(taskMembers)
        .where(eq(taskMembers.taskId, input.card.id));
      for (const m of members) wanted.add(m.id);
    }
  }
  const ids = [...wanted];
  if (ids.length === 0) return { mentionIds: [], mentionNames: [] };
  const rows = await db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .where(and(inArray(staffUsers.id, ids), eq(staffUsers.isActive, true)));
  return {
    mentionIds: rows.map((r) => r.id),
    mentionNames: rows.map((r) => r.name),
  };
}

/** The person if they are still active, otherwise the fallback. */
export async function activeOwner(db: Db, staffId: string, fallback: string | null) {
  const [person] = await db
    .select({ id: staffUsers.id })
    .from(staffUsers)
    .where(and(eq(staffUsers.id, staffId), eq(staffUsers.isActive, true)));
  return person?.id ?? fallback;
}

/** What names a point, so that one a person dismissed is not raised again. */
export function suggestionKey(kind: string, title: string) {
  const plain = title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return createHash("sha256").update(`${kind}:${plain}`).digest("hex").slice(0, 16);
}
