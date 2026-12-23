// Client email that came in while the AI is stopped. The project agent is what tells people of
// a new email, so while it cannot run the PM hears of it from here instead.
import { and, desc, eq, gt, isNotNull, isNull, notExists, sql } from "drizzle-orm";

import type { Db } from "../../db/client";
import { aiRuns, clients, emails, projects } from "../../db/schema";
import { sensitiveIn } from "../../lib/screen";
import { notify } from "../notifications";
import { projectPeople } from "../system-cards";

/** As far back as the project agent looks. */
const LOOK_BACK_HOURS = 72;

/** Tells the PM of each client email the agent has not read, once per email. */
export async function tellOfUnreadMail(db: Db, now = new Date()) {
  const rows = await db
    .select({ mail: emails, client: clients.name })
    .from(emails)
    .innerJoin(clients, eq(clients.id, emails.clientId))
    .where(
      and(
        eq(emails.state, "received"),
        eq(emails.automatic, false),
        isNotNull(emails.clientId),
        gt(emails.occurredAt, new Date(now.getTime() - LOOK_BACK_HOURS * 3_600_000)),
        notExists(
          db
            .select({ one: sql`1` })
            .from(aiRuns)
            .where(and(eq(aiRuns.job, "agent_mail"), eq(aiRuns.inputHash, sql`${emails.id}::text`))),
        ),
      ),
    );
  let told = 0;
  for (const { mail, client } of rows) {
    // An email on no book goes to the PM of the client's newest active one.
    const [newest] = mail.projectId
      ? [{ id: mail.projectId }]
      : await db
          .select({ id: projects.id })
          .from(projects)
          .where(and(eq(projects.clientId, mail.clientId!), eq(projects.state, "active"), isNull(projects.archivedAt)))
          .orderBy(desc(projects.createdAt))
          .limit(1);
    if (!newest) continue;
    const { pmId, amId, adminId } = await projectPeople(db, newest.id);
    const recipientId = pmId ?? amId ?? adminId;
    if (!recipientId) continue;
    const withheld = mail.heldBack || sensitiveIn(mail.subject).length > 0;
    const sent = await notify(db, {
      recipientId,
      kind: "ai_escalation",
      title: `${client} sent an email the AI has not read`,
      body: `${withheld ? "(subject withheld)" : `"${mail.subject.slice(0, 120)}"`}. The AI is stopped for now, so please read it yourself.`,
      href: `/clients/${mail.clientId}?tab=history`,
      entityType: "email",
      entityId: mail.id,
      dedupeKey: `unread-email-${mail.id}`,
    });
    if (sent) told += 1;
  }
  return told;
}
