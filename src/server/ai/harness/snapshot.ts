// A compact index of one book, so the agent pulls full records only when it needs them.
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { Db } from "../../../db/client";
import { briefs, attachments, clients, projects, staffUsers, taskChecklists, tasks } from "../../../db/schema";
import { agreedFacts } from "../../../lib/agreed-services";
import { dateIn } from "../../../lib/dates";
import { readAgreed } from "../../agreed-services";
import { repeatedFiles } from "../../repeated-files";
import { lastChecks } from "../file-checks";
import { businessTimeZone } from "../../time-zone";
import { BRIEF_STATUS_FOR_AI } from "../../../lib/intake";
import { redactText } from "../../../lib/screen";

/** Lightweight initial snapshot (~compact index) so the agent pulls deep records on demand. */
export async function buildCompactSnapshot(db: Db, projectId: string, now = new Date()) {
  const [project] = await db
    .select({
      id: projects.id,
      bookTitle: projects.bookTitle,
      stage: projects.stage,
      state: projects.state,
      pmId: projects.pmId,
      amId: projects.amId,
      clientName: clients.name,
    })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .where(and(eq(projects.id, projectId), isNull(projects.archivedAt)));
  if (!project) return null;

  const staffRows = await db
    .select({ id: staffUsers.id, name: staffUsers.name })
    .from(staffUsers)
    .where(eq(staffUsers.isActive, true));
  const staffById = new Map(staffRows.map((s) => [s.id, s.name]));

  const openCards = await db
    .select({
      id: tasks.id,
      title: tasks.title,
      stage: tasks.stage,
      clientType: tasks.clientType,
      dueDate: tasks.dueDate,
      assigneeId: tasks.assigneeId,
      waitingSince: tasks.waitingSince,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        isNull(tasks.archivedAt),
        inArray(tasks.stage, ["onboarded", "todo", "in_progress", "review", "revisions", "waiting", "ready", "on_hold"]),
      ),
    );

  const cardIds = openCards.map((c) => c.id);
  const checklistRows = cardIds.length
    ? await db
        .select({
          taskId: taskChecklists.taskId,
          total: sql<number>`count(*)::int`,
          done: sql<number>`count(*) filter (where ${taskChecklists.completedAt} is not null)::int`,
        })
        .from(taskChecklists)
        .where(inArray(taskChecklists.taskId, cardIds))
        .groupBy(taskChecklists.taskId)
    : [];
  const checklistMap = new Map(checklistRows.map((r) => [r.taskId, { done: r.done, total: r.total }]));

  // What of the client's work has gone to them, so work that only passed our check is not taken as sent.
  const clientCardIds = openCards.filter((c) => c.clientType).map((c) => c.id);
  const fileRows = clientCardIds.length
    ? await db
        .select()
        .from(attachments)
        .where(and(inArray(attachments.taskId, clientCardIds), isNull(attachments.removedAt)))
        .orderBy(asc(attachments.createdAt), asc(attachments.id))
    : [];
  const repeats = await repeatedFiles(fileRows);
  const checks = await lastChecks(db, clientCardIds);
  /** Work in Waiting for Feedback has gone out, so a plan that still says "check" or "send" is out of date. */
  const withClient = (cardId: string, since: string | null) => {
    const sent = fileRows
      .filter((f) => f.taskId === cardId && f.sentToClientAt)
      .toSorted((a, b) => b.sentToClientAt!.getTime() - a.sentToClientAt!.getTime())[0];
    return [
      `With the client${since ? ` since ${since}` : ""}: our check is done and the next move is theirs.`,
      ...(sent ? [`Last file sent to them: ${redactText(sent.name).text}, ${sent.sentToClientAt!.toISOString()}.`] : []),
    ].join(" ");
  };
  const filesOn = (cardId: string) => {
    const onCard = fileRows.filter((f) => f.taskId === cardId);
    const files = onCard.filter((f) => !f.clientFileId);
    const theirs = onCard.filter((f) => f.clientFileId);
    const newest = files.at(-1);
    const earlier = newest && repeats.get(newest.id);
    return {
      onCard: files.length,
      ...(theirs.length > 0
        ? {
            fromClient: theirs.map((f) => ({ fileId: f.id, name: redactText(f.name).text })),
            fromClientMeans: "What the client sent us to work from. It is not our work and says nothing about progress.",
          }
        : {}),
      sentToClient: files.filter((f) => f.sentToClientAt).length,
      ...(newest
        ? {
            newest: {
              fileId: newest.id,
              name: redactText(newest.name).text,
              addedBy: staffById.get(newest.uploadedById ?? "") ?? newest.externalUploader ?? null,
              at: newest.createdAt.toISOString(),
              ...(earlier
                ? { repeat: `Exactly the same file as the one added ${earlier.createdAt.toISOString()}. Nothing in it has changed.` }
                : {}),
            },
          }
        : {}),
    };
  };

  const { list } = await readAgreed(db, projectId);
  // Always shown, so a plan that wrongly says a form is in is put right.
  const forms = await db.select({ type: briefs.type, status: briefs.status }).from(briefs).where(eq(briefs.projectId, projectId));
  const facts = agreedFacts(list);

  const snapshot = {
    today: dateIn(businessTimeZone(), now),
    project: {
      id: project.id,
      bookTitle: project.bookTitle,
      stage: project.stage,
      clientName: project.clientName,
      pm: project.pmId ? staffById.get(project.pmId) ?? null : null,
      am: project.amId ? staffById.get(project.amId) ?? null : null,
      briefForms: Object.fromEntries(forms.map((f) => [f.type, BRIEF_STATUS_FOR_AI[f.status]])),
    },
    // What the client agreed to. Never what their plan usually has.
    agreed: list.known
      ? {
          ...facts,
          ...(list.unnamedPlatforms && facts.platforms.length === 0 ? { platformCount: list.unnamedPlatforms } : {}),
          other: list.items.filter((i) => i.agreed).map((i) => redactText(i.text).text),
          notAgreed: facts.notAgreed.map((line) => redactText(line).text),
        }
      : "No plan or agreed services are on record.",
    openCards: openCards.map((c) => ({
      id: c.id,
      title: c.title,
      stage: c.stage,
      clientType: c.clientType,
      dueDate: c.dueDate,
      owner: staffById.get(c.assigneeId) ?? null,
      checklist: checklistMap.get(c.id) ?? { done: 0, total: 0 },
      ...(c.clientType ? { files: filesOn(c.id) } : {}),
      ...(checks.has(c.id) ? { fileCheck: checks.get(c.id) } : {}),
      ...(c.clientType && c.stage === "waiting" ? { note: withClient(c.id, c.waitingSince) } : {}),
      ...(c.stage === "ready" ? { note: "Passed our check, not with the client yet. The PM or AM still has to send it." } : {}),
    })),
  };

  return { project, snapshot };
}
