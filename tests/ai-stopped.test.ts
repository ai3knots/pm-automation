// The daily budget, and what people are told while the AI is stopped.
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { aiRuns, emails, notifications, projects } from "../src/db/schema";
import { tokensUsedOn } from "../src/server/ai/usage";
import { tellOfUnreadMail } from "../src/server/mail/unread";
import { addManagedProject, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const NOW = new Date("2031-03-05T10:00:00Z");

describe("the daily budget", () => {
  it("counts text the model had already read for a tenth", () =>
    rolledBack(async (db) => {
      const run = { job: "test", inputHash: "x", model: "m", promptVersion: "1", createdAt: NOW };
      await db.insert(aiRuns).values([
        { ...run, inputTokens: 1000, cachedInputTokens: 800, outputTokens: 50 },
        { ...run, inputTokens: 100, outputTokens: 10 },
        { ...run },
      ]);
      expect(await tokensUsedOn(db, { now: NOW })).toBe(200 + 80 + 50 + 110);
    }));
});

describe("tellOfUnreadMail", () => {
  it("tells the PM once of an email the agent has not read, and of no other", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const [{ clientId }] = await db.select().from(projects).where(eq(projects.id, project.id));
      const mail = {
        state: "received" as const,
        address: "client@example.com",
        body: "I approve this.",
        clientId,
        occurredAt: new Date(NOW.getTime() - 60_000),
      };
      const [filed, unfiled, read] = await db
        .insert(emails)
        .values([
          { ...mail, subject: "The cover", projectId: project.id, messageId: "<a@x>" },
          { ...mail, subject: "On no book", messageId: "<b@x>" },
          { ...mail, subject: "Already read", projectId: project.id, messageId: "<c@x>" },
          { ...mail, subject: "Out of office", automatic: true, projectId: project.id, messageId: "<d@x>" },
          { ...mail, subject: "Old", occurredAt: new Date(NOW.getTime() - 100 * 3_600_000), projectId: project.id, messageId: "<e@x>" },
        ])
        .returning();
      await db.insert(aiRuns).values({ job: "agent_mail", inputHash: read.id, model: "m", promptVersion: "1", createdAt: NOW });

      await tellOfUnreadMail(db, NOW);
      await tellOfUnreadMail(db, NOW);
      const told = await db.select().from(notifications).where(eq(notifications.recipientId, pm.id));
      const ours = told.filter((n) => n.entityType === "email");
      expect(ours.map((n) => n.entityId).sort()).toEqual([filed.id, unfiled.id].sort());
      expect(ours.find((n) => n.entityId === filed.id)!.body).toContain('"The cover"');
    }));
});
