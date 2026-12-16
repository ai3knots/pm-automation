// Builds the context for a book the AI may read, or says there is nothing to read.
import { eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { projects } from "../../db/schema";
import { buildProjectContext, contextHash, renderContext } from "./context";

/** Null when the book is not active: paused, finished and cancelled books are left alone. */
export async function buildContextOrNothing(db: Db, projectId: string, now: Date) {
  const [project] = await db
    .select({ state: projects.state })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (project?.state !== "active") return null;
  const context = await buildProjectContext(db, projectId, now);
  // Keep the stable project context first and volatile date last to preserve Gemini prefix caching.
  const rendered = [
    renderContext(context),
    "",
    `Today is ${context.facts.today}.`,
  ].join("\n");
  return { context, hash: contextHash(context), rendered };
}
