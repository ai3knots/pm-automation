// New work for the production team that came out of a conversation with the client. The AI only
// ever suggests it: price and scope are for the PM or AM to agree first.
import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { staffUsers, tasks } from "../../db/schema";
import { outsideAgreed } from "../../lib/agreed-services";
import { MAX_DAYS_AHEAD } from "../../lib/ai-progress";
import { dateIn } from "../../lib/dates";
import { type Department, departmentsLedBy } from "../../lib/roles";
import { screenText } from "../../lib/screen";
import { addSystemProposal, pendingProposal } from "../agent/proposals";
import { readAgreed } from "../agreed-services";
import { businessTimeZone } from "../time-zone";
import { autonomyFor, logAiAction } from "./autopilot";

type Env = Record<string, string | undefined>;

/** Whoever leads the department, to do the work or hand it on. */
export async function headOf(db: Db, department: Department) {
  const people = await db
    .select({ id: staffUsers.id, name: staffUsers.name, role: staffUsers.role })
    .from(staffUsers)
    .where(eq(staffUsers.isActive, true))
    .orderBy(asc(staffUsers.createdAt), asc(staffUsers.id));
  return people.find((p) => departmentsLedBy(p.role).includes(department)) ?? null;
}

export async function suggestProductionCard(
  db: Db,
  input: {
    projectId: string;
    title: string;
    description: string;
    department: Department;
    dueDate: string | null;
    priority: "low" | "medium" | "high";
    reason: string;
    evidence: string[];
    now: Date;
    env?: Env;
  },
): Promise<{ ok: true; owner: string | null } | { ok: false; error: string }> {
  const { projectId, title, now } = input;
  const no = (error: string) => ({ ok: false as const, error });
  const autonomy = await autonomyFor(db, "card_changes", projectId, input.env);
  if (autonomy.mode === "off") return no(autonomy.why ?? "Card changes are switched off");
  // Production staff do not see prices.
  const found = screenText(`${title}\n${input.description}`);
  if (found.includes("price")) return no("Leave the price out of the card: production staff read it");
  if (found.length > 0) return no("The card text reads like sensitive details");
  const today = dateIn(businessTimeZone(), now);
  const latest = dateIn(businessTimeZone(), new Date(now.getTime() + MAX_DAYS_AHEAD * 86_400_000));
  if (input.dueDate && (input.dueDate < today || input.dueDate > latest)) return no("The date is in the past or too far ahead");
  const [open] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        isNull(tasks.archivedAt),
        notInArray(tasks.stage, ["completed", "cancelled", "published"]),
        inArray(sql<string>`lower(trim(${tasks.title}))`, [title.trim().toLowerCase()]),
      ),
    )
    .limit(1);
  if (open) return no("A card with that name is already open");

  const outside = outsideAgreed((await readAgreed(db, projectId)).list, title);
  if (outside) {
    return no(
      `${outside.label} is not among the services agreed with this client, so it gets no card. If the client now wants it, tell the PM with flag_scope_issue`,
    );
  }

  const head = await headOf(db, input.department);
  const key = `production:${title.trim().toLowerCase()}`.slice(0, 120);
  if (await pendingProposal(db, projectId, key)) return no("That card is already suggested and waits for a person");
  await db.transaction(async (tx) => {
    const proposalId = await addSystemProposal(
      tx,
      projectId,
      {
        kind: "task_suggestion",
        key,
        title,
        description: input.description,
        reason: input.reason,
        evidence: input.evidence,
        priority: input.priority,
        department: input.department,
        ...(head ? { ownerId: head.id, ownerName: head.name } : {}),
        ...(input.dueDate ? { dueDate: input.dueDate } : {}),
      },
      now,
      { key },
    );
    await logAiAction(tx, {
      projectId,
      kind: "card_changes",
      mode: autonomy.mode,
      decision: "queued",
      summary: `Suggested new work: ${title}`,
      reason: "New production work is for the PM or AM to agree",
      proposalId,
      now,
    });
  });
  return { ok: true, owner: head?.name ?? null };
}
