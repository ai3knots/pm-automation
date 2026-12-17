import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  aiRuns,
  brands,
  clientMemories,
  concerns,
  deals,
  emails,
  handoffs,
  paymentModes,
  payments,
  paymentSplits,
} from "../src/db/schema";
import { loadActorById } from "../src/server/access";
import {
  askAuditThread,
  createAuditThread,
  getAuditThreadMessages,
} from "../src/server/ai/harness/client-audit";
import type { HarnessEvent } from "../src/server/ai/harness/types";
import type { AiProvider, AiTurnRequest, AiTurnResponse } from "../src/server/ai/provider";
import {
  computeClientAuditFindings,
  getClientAuditDossier,
} from "../src/server/analytics/client-audit";
import { getRevenueAnalytics } from "../src/server/analytics/revenue";
import { verifyAuditCitations } from "../src/server/comment-sources";
import { unseal } from "../src/server/crypto/vault";
import { createEmailTemplate, renderEmailTemplate } from "../src/server/email-templates";
import { createMailAccount, mailAccountAad, unsealMailAccountCredentials } from "../src/server/mail/accounts";
import { parseMail, verdict } from "../src/server/mail/parse";
import {
  getUnreadNotificationCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notify,
} from "../src/server/notifications";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();
const NOW = new Date("2026-12-16T12:00:00Z");

function fakeStreamProvider(turns: AiTurnResponse[]): AiProvider {
  let idx = 0;
  return {
    async generate() {
      throw new Error("generate() not expected");
    },
    async generateTurn(_req: AiTurnRequest) {
      const next = turns[idx++];
      if (!next) throw new Error("No more scripted turns");
      return next;
    },
    async generateTurnStream(_req: AiTurnRequest, onDelta) {
      const next = turns[idx++];
      if (!next) throw new Error("No more scripted turns");
      if (next.text) {
        await onDelta(next.text);
      }
      return next;
    },
  };
}

describe("Phase 4: Revenue Analytics, Unified Client Audit AI, Multi-Mailbox, Notifications & Templates", () => {
  it("computes multi-currency revenue analytics and respects RBAC scoping", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const actor = (await loadActorById(db, admin.id))!;
      const { client } = await addManagedProject(db);

      const [brand] = await db
        .insert(brands)
        .values({ name: "Test Press", slug: `test-press-${randomUUID().slice(0, 8)}` })
        .returning();

      const [mode] = await db
        .insert(paymentModes)
        .values({
          name: "Stripe Test",
          slug: `stripe-test-${randomUUID().slice(0, 6)}`,
          processorType: "card",
          isActive: true,
        })
        .returning();

      const [deal] = await db
        .insert(deals)
        .values({
          clientId: client.id,
          brandId: brand.id,
          primarySellerId: admin.id,
          closedById: admin.id,
          dealNumber: `D-${randomUUID().slice(0, 6)}`,
          title: "Publishing Package",
          kind: "front_sale",
          status: "closed_won",
          handoffStatus: "provisioned",
          currency: "USD",
          subtotalCents: 200_000,
          grossAmountCents: 200_000,
          closedAt: NOW,
        })
        .returning();

      const [p1] = await db
        .insert(payments)
        .values({
          dealId: deal.id,
          clientId: client.id,
          paymentModeId: mode.id,
          kind: "front_sale",
          amountCents: 100_000,
          processorFeeCents: 3_000,
          approvalStatus: "approved",
          decidedById: admin.id,
          decidedAt: NOW,
          occurredAt: NOW,
          recordedById: admin.id,
        })
        .returning();

      const [p2] = await db
        .insert(payments)
        .values({
          dealId: deal.id,
          clientId: client.id,
          paymentModeId: mode.id,
          kind: "upsell",
          amountCents: 50_000,
          processorFeeCents: 1_500,
          approvalStatus: "approved",
          decidedById: admin.id,
          decidedAt: NOW,
          occurredAt: NOW,
          recordedById: admin.id,
        })
        .returning();

      const [pPending] = await db
        .insert(payments)
        .values({
          dealId: deal.id,
          clientId: client.id,
          paymentModeId: mode.id,
          kind: "front_sale",
          amountCents: 25_000,
          processorFeeCents: 0,
          approvalStatus: "pending",
          occurredAt: NOW,
          recordedById: admin.id,
        })
        .returning();

      await db.insert(paymentSplits).values([
        { paymentId: p1.id, staffId: admin.id, roleAtSale: "front_seller", shareBps: 10_000, amountCents: 100_000 },
        { paymentId: p2.id, staffId: admin.id, roleAtSale: "upseller", shareBps: 10_000, amountCents: 50_000 },
        { paymentId: pPending.id, staffId: admin.id, roleAtSale: "front_seller", shareBps: 10_000, amountCents: 25_000 },
      ]);

      const [refund] = await db
        .insert(payments)
        .values({
          dealId: deal.id,
          clientId: client.id,
          paymentModeId: mode.id,
          kind: "refund",
          amountCents: 10_000,
          processorFeeCents: 0,
          approvalStatus: "approved",
          decidedById: admin.id,
          decidedAt: NOW,
          occurredAt: NOW,
          recordedById: admin.id,
        })
        .returning();
      await db.insert(paymentSplits).values({
        paymentId: refund.id,
        staffId: admin.id,
        roleAtSale: "front_seller",
        shareBps: 10_000,
        amountCents: 10_000,
      });

      const analytics = await getRevenueAnalytics(db, actor, {
        from: "2026-12-01",
        to: "2026-12-31",
        brandId: brand.id,
        granularity: "day",
      });

      expect(analytics.kpis).toMatchObject({
        grossCollectedCents: 150_000,
        refundCents: 10_000,
        chargebackCents: 0,
        processorFeeCents: 4_500,
        netCollectedCents: 135_500,
        pendingCents: 25_000,
      });
      expect(analytics.leaderboard[0]).toMatchObject({
        staffId: admin.id,
        frontSaleCents: 100_000,
        upsellCents: 50_000,
        totalCents: 150_000,
      });
      expect(analytics.byBrand[0]).toMatchObject({ brandId: brand.id, grossCents: 150_000 });
      expect(analytics.byMode[0]).toMatchObject({ paymentModeId: mode.id, grossCents: 150_000 });
    }));

  it("computes deterministic Client Audit findings, verifies expanded citations, streams, meters client-level ai_runs, and has zero vault imports", () =>
    rolledBack(async (db) => {
      const auditSource = readFileSync(
        join(process.cwd(), "src/server/ai/harness/client-audit.ts"),
        "utf8",
      );
      const readToolsSource = readFileSync(
        join(process.cwd(), "src/server/ai/harness/client-read-tools.ts"),
        "utf8",
      );
      expect(auditSource).not.toMatch(/from\s+["'][^"']*crypto\/vault/);
      expect(readToolsSource).not.toMatch(/from\s+["'][^"']*crypto\/vault/);

      const admin = await addStaff(db, "admin");
      const actor = (await loadActorById(db, admin.id))!;
      const { client, project } = await addManagedProject(db);
      const other = await addManagedProject(db);

      const [concern] = await db
        .insert(concerns)
        .values({
          projectId: project.id,
          severity: "major",
          status: "open",
          source: "staff",
          raisedById: admin.id,
          summary: "Client upset over cover turnaround delay",
        })
        .returning();

      await db.insert(handoffs).values({
        projectId: project.id,
        status: "draft",
        promises: ["Deliver 3 cover concepts within 5 business days"],
      });

      const [mem] = await db
        .insert(clientMemories)
        .values({
          clientId: client.id,
          sourceProjectId: project.id,
          note: "Prefers email updates over morning calls",
          approvedById: admin.id,
          approvedAt: NOW,
          expiresAt: new Date(NOW.getTime() + 90 * 86_400_000),
        })
        .returning();

      const [mail] = await db
        .insert(emails)
        .values({
          state: "received",
          address: "client@example.com",
          subject: "Cover feedback",
          body: "Looks great",
          messageId: `<${randomUUID()}@example.com>`,
          clientId: client.id,
          projectId: project.id,
          occurredAt: new Date(NOW.getTime() - 72 * 3_600_000),
        })
        .returning();

      const [otherMail] = await db
        .insert(emails)
        .values({
          state: "received",
          address: "other@example.com",
          subject: "Other client",
          body: "Secret",
          messageId: `<${randomUUID()}@example.com>`,
          clientId: other.client.id,
          projectId: other.project.id,
          occurredAt: NOW,
        })
        .returning();

      // Deterministic Client Audit dossier & findings check
      const dossier = await getClientAuditDossier(db, actor, client.id);
      const summary = computeClientAuditFindings(dossier, NOW);
      expect(summary.overallStatus).toBe("critical");
      expect(summary.pitchBlocked).toBe(true);
      expect(summary.findings.some((f) => f.code === "OPEN_MAJOR_CONCERN")).toBe(true);
      expect(summary.findings.some((f) => f.code === "UNCONFIRMED_SPOKEN_PROMISES")).toBe(true);
      expect(summary.findings.some((f) => f.code === "UNANSWERED_CLIENT_EMAIL")).toBe(true);

      // Expanded citation verification & financial RBAC isolation
      const verified = await verifyAuditCitations(
        db,
        { clientId: client.id, projectId: project.id, canReadFinancials: false },
        [
          { kind: "email", emailId: mail.id, quote: "Looks great" },
          { kind: "email", emailId: otherMail.id },
          { kind: "concern", concernId: concern.id },
          { kind: "handoff", projectId: project.id },
          { kind: "memory", memoryId: mem.id },
          { kind: "payment", paymentId: randomUUID() },
          { kind: "deal", dealId: randomUUID() },
        ],
      );
      expect(verified).toHaveLength(4);
      expect(verified.map((c) => c.kind)).toEqual(["email", "concern", "handoff", "memory"]);

      // Client-level thread (projectId === null) -> verifies ai_runs metering also works without projectId
      const thread = await createAuditThread(db, actor, {
        clientId: client.id,
        projectId: null,
        title: "Client Audit Check",
      });

      const events: HarnessEvent[] = [];
      const provider = fakeStreamProvider([
        {
          text: "",
          toolCalls: [
            {
              id: "c0",
              name: "get_client_audit_signals",
              args: {},
            },
            {
              id: "c1",
              name: "cite_sources",
              args: { citations: [{ kind: "email", emailId: mail.id, quote: "Looks great" }] },
            },
          ],
          inputTokens: 50,
          cachedInputTokens: 0,
          outputTokens: 20,
        },
        {
          text: "Client approved the cover. Also my password is secret123.",
          toolCalls: [],
          inputTokens: 70,
          cachedInputTokens: 20,
          outputTokens: 15,
        },
      ]);

      const { assistantMessage } = await askAuditThread(
        db,
        provider,
        actor,
        thread.id,
        { message: "What did the client say about the cover?", mode: "full_audit" },
        { onEvent: (ev) => void events.push(ev), now: NOW },
      );

      expect(events.map((e) => e.type)).toEqual([
        "tool_start",
        "tool_end",
        "tool_start",
        "citations",
        "tool_end",
        "text_delta",
        "done",
      ]);
      expect(assistantMessage.citations).toHaveLength(1);
      expect(assistantMessage.content).not.toContain("secret123");
      expect(assistantMessage.harnessRunId).toBeTruthy();

      // Verify ai_runs recorded token usage even when projectId is null
      const runRows = await db
        .select()
        .from(aiRuns)
        .where(eq(aiRuns.job, "harness:client_audit"));
      expect(runRows.length).toBeGreaterThanOrEqual(1);

      const loaded = await getAuditThreadMessages(db, actor, thread.id);
      expect(loaded.messages).toHaveLength(2);
    }));

  it("enforces mail_accounts AAD isolation and configurable trustedAuthHost DMARC check", () =>
    rolledBack(async (db) => {
      const env = { SECRETS_KEY: randomBytes(32).toString("base64") };
      const acc = await createMailAccount(
        db,
        {
          address: `support-${randomUUID().slice(0, 6)}@example.com`,
          displayName: "Support",
          purpose: "support",
          username: "support@example.com",
          password: "app-password-123",
        },
        env,
      );

      const rows = await db.query.mailAccounts.findMany({
        where: (t) => eq(t.id, acc.id),
      });
      const creds = unsealMailAccountCredentials(rows[0], env);
      expect(creds).toEqual({ username: "support@example.com", password: "app-password-123" });
      expect(() => unseal(rows[0].credentialsSealed, mailAccountAad(randomUUID()), env)).toThrow();

      expect(verdict("mx.google.com; dmarc=pass", "mx.google.com")).toBe(true);
      expect(verdict("mail.custom.org; dmarc=pass", "mx.google.com")).toBeNull();
      expect(verdict("mail.custom.org; dmarc=pass", "mail.custom.org")).toBe(true);

      const parsed = await parseMail(
        "From: client@example.com\r\nSubject: Hello\r\nAuthentication-Results: mail.custom.org; dmarc=pass\r\n\r\nHi there",
        { trustedAuthHost: "mail.custom.org" },
      );
      expect(parsed.senderVerified).toBe(true);
    }));

  it("dedupes notifications and tracks unread/read state", () =>
    rolledBack(async (db) => {
      const staff = await addStaff(db, "pm");
      const first = await notify(db, {
        recipientId: staff.id,
        kind: "pm_handoff",
        title: "New handoff ready",
        href: "/deals",
        dedupeKey: "handoff:123",
      });
      const dup = await notify(db, {
        recipientId: staff.id,
        kind: "pm_handoff",
        title: "New handoff ready",
        href: "/deals",
        dedupeKey: "handoff:123",
      });

      expect(first).not.toBeNull();
      expect(dup).toBeNull();
      expect(await getUnreadNotificationCount(db, staff.id)).toBe(1);

      await markNotificationRead(db, staff.id, first!.id);
      expect(await getUnreadNotificationCount(db, staff.id)).toBe(0);

      await notify(db, {
        recipientId: staff.id,
        kind: "task_assigned",
        title: "Task assigned",
        href: "/my-work",
      });
      const listed = await listNotifications(db, staff.id, { unreadOnly: true });
      expect(listed.unreadCount).toBe(1);
      expect(listed.items).toHaveLength(1);

      await markAllNotificationsRead(db, staff.id);
      expect(await getUnreadNotificationCount(db, staff.id)).toBe(0);
    }));

  it("validates allowlisted email template variables and rejects sensitive content", () =>
    rolledBack(async (db) => {
      const tpl = await createEmailTemplate(db, {
        slug: `welcome-${randomUUID().slice(0, 6)}`,
        name: "Welcome Email",
        subject: "Welcome {{client_name}} to {{brand_name}}",
        body: "Hi {{client_name}}, your book {{book_title}} is now in {{project_stage}}.",
      });

      const rendered = renderEmailTemplate(tpl, {
        client_name: "Jane",
        brand_name: "Apex",
        book_title: "My Memoir",
        project_stage: "onboarding",
      });
      expect(rendered.subject).toBe("Welcome Jane to Apex");
      expect(rendered.body).toContain("My Memoir");

      expect(() =>
        renderEmailTemplate(
          { subject: "Hi {{unknown_var}}", body: "Body" },
          {},
        ),
      ).toThrow();

      expect(() =>
        renderEmailTemplate(
          { subject: "Hi {{client_name}}", body: "Your password is {{sender_name}}" },
          { client_name: "Jane", sender_name: "secret123" },
        ),
      ).toThrow();
    }));
});
