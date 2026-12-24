// What the ERP says was sold, kept in the project's history. It never holds
// amounts. It needs a key that may read sales; without one, nothing happens.
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { erpLinks, projects, timelineEntries } from "../../db/schema";
import { saleLine } from "../../lib/erp";
import { notify } from "../notifications";
import type { ErpSource } from "./client";

/**
 * Notes the sales not noted before. Those there when first read are history; a
 * later one is new work, so the PM is told. Never stops what it is called from.
 */
export async function noteSales(db: Db, erp: ErpSource, projectId: string, erpId: number, now = new Date()) {
  try {
    const sales = await erp.deal?.(erpId);
    if (!sales?.length) return;
    await db.transaction(async (tx) => {
      const [project] = await tx.select().from(projects).where(eq(projects.id, projectId));
      const known = await tx
        .select({ erpId: erpLinks.erpId })
        .from(erpLinks)
        .where(and(eq(erpLinks.kind, "sale"), eq(erpLinks.projectId, projectId)));
      for (const sale of sales) {
        if (known.some((l) => l.erpId === sale.id)) continue;
        // A client's sales show on each of their projects there: each is noted on one here.
        const [added] = await tx
          .insert(erpLinks)
          .values({ kind: "sale", localId: randomUUID(), erpId: sale.id, projectId, syncedAt: now })
          .onConflictDoNothing()
          .returning({ id: erpLinks.id });
        if (!added) continue;
        const line = saleLine(sale);
        await tx.insert(timelineEntries).values({
          projectId,
          occurredAt: now,
          recordedByType: "system",
          kind: "record_change",
          summary: `From the ERP: ${line}`,
        });
        if (known.length === 0 || !project.pmId) continue;
        await notify(tx, {
          recipientId: project.pmId,
          actorType: "system",
          kind: "erp_update",
          title: `${project.bookTitle}: ${line}`,
          body: project.bookTitle,
          href: `/projects/${projectId}`,
          entityType: "project",
          entityId: projectId,
          dedupeKey: `erp-sale-${sale.id}`,
        });
      }
    });
  } catch (error) {
    console.error(error);
  }
}
