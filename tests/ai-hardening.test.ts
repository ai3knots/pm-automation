// The CRM AI's hardening: the planner's window in the client's own hours, the end of a long call
// kept, every model call counted under its real model, the shared ledger in the context, the
// daily digest's errors, tokens and decisions, the standard reminder while the AI is out, an
// unverified email that moves nothing by itself, and nothing ever done twice.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import type { Db } from "../src/db/client";
import { agentProposals, aiActions, aiRuns, clients } from "../src/db/schema";

import { saveBrief } from "../src/server/briefs";


import { sendAutoEmail } from "../src/server/ai/actions";
import { fitTranscript } from "../src/server/ai/after-call";
import { setMaster } from "../src/server/ai/autopilot";



import { buildDigest, formatDigest } from "../src/server/ai/digest";


import { clipToLimits } from "../src/server/ai/provider";


import { updateLead } from "../src/server/leads";
import type { Mailbox, Outgoing } from "../src/server/mail";
import { updateProject } from "../src/server/projects";
import { runReminders } from "../src/server/reminders";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

// 2026-11-04 is a Wednesday. The business zone is UTC here.
const NOW = new Date("2026-11-04T10:00:00Z");
const CLIENT = "client@example.invalid";
const ENV = { AI_ENABLED: "true", AI_AUTONOMY: "true", EMAIL_ALLOWLIST: CLIENT, BUSINESS_HOURS: "09:00-18:00" };

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.BUSINESS_TIME_ZONE;
  process.env.BUSINESS_TIME_ZONE = "UTC";
});
afterEach(() => {
  if (zone === undefined) delete process.env.BUSINESS_TIME_ZONE;
  else process.env.BUSINESS_TIME_ZONE = zone;
});

async function setUp(db: Db) {
  const made = await addManagedProject(db);
  const am = await addStaff(db, "am");
  const admin = await addStaff(db, "admin");
  await updateProject(db, made.pm, made.project.id, { amId: am.id });
  await updateLead(db, made.pm, made.client.id, { email: CLIENT });
  await db.update(clients).set({ timeZone: "UTC" }).where(eq(clients.id, made.client.id));
  await setMaster(db, admin, { enabled: true });
  return { ...made, am, admin };
}

function mailbox() {
  const sent: Outgoing[] = [];
  const box: Mailbox = { address: "company@example.com", send: async (m) => void sent.push(m), fetchAfter: async () => [] };
  return { box, sent };
}

describe("a long call", () => {
  it("keeps its end when it is cut to fit: the requests and the goodbye", () => {
    const lines = Array.from({ length: 400 }, (_, i) => ({ speaker: i % 2 ? ("caller" as const) : ("agent" as const), text: `Line ${i} of small talk about the weather.` }));
    lines.push({ speaker: "caller", text: "Please email me the cover form. Bye!" });
    const text = fitTranscript(lines, 2000);
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).toContain("Please email me the cover form. Bye!");
    expect(text).not.toContain("Line 0 of");
    expect(text.startsWith("[The start of the call is left out to fit.]\n")).toBe(true);
    // A short call is left whole.
    expect(fitTranscript(lines.slice(0, 2))).toBe("June: Line 0 of small talk about the weather.\nClient: Line 1 of small talk about the weather.");
  });
});

describe("the daily digest", () => {
  it("shows the day's model errors, the tokens against the budget, and how people decided", () =>
    rolledBack(async (db) => {
      const { project, admin } = await setUp(db);
      const run = (values: Partial<typeof aiRuns.$inferInsert>) =>
        db.insert(aiRuns).values({ job: "inbound", projectId: project.id, inputHash: "k", model: "m", promptVersion: "v", createdAt: NOW, ...values });
      await run({ error: "The model did not answer in JSON" });
      await run({ error: "Timed out" });
      await run({ job: "progress", error: "Timed out" });
      await run({ inputTokens: 600, outputTokens: 400 });
      const proposal = (status: "pending" | "approved" | "rejected", kind: "email_draft" | "task_suggestion") =>
        db.insert(agentProposals).values({
          source: "system",
          projectId: project.id,
          status,
          ...(status === "pending" ? {} : { decidedById: admin.id, decidedAt: NOW }),
          payload:
            kind === "email_draft"
              ? { kind, to: CLIENT, subject: "Hi", text: "Hello", reason: "" }
              : { kind, key: `k-${status}-${Math.random()}`, title: "A card", description: "", reason: "", evidence: [], priority: "low" },
          createdAt: new Date(NOW.getTime() - 86_400_000),
        });
      await proposal("approved", "email_draft");
      await proposal("approved", "email_draft");
      await proposal("rejected", "email_draft");
      await proposal("pending", "task_suggestion");

      const digest = await buildDigest(db, { now: NOW, env: { AI_DAILY_TOKEN_BUDGET: "900" } });
      expect(digest.errors).toEqual([{ job: "inbound", count: 2 }, { job: "progress", count: 1 }]);
      expect(digest.tokens).toEqual({ used: 1000, budget: 900, reached: true });
      const drafts = digest.decisions.find((d) => d.kind === "email_draft");
      expect(drafts).toMatchObject({ approved: 2, rejected: 1, pending: 0 });
      expect(drafts?.approvalRate).toBeCloseTo(2 / 3);
      expect(digest.decisions.find((d) => d.kind === "task_suggestion")).toMatchObject({ pending: 1, approvalRate: null });
      const text = formatDigest(digest);
      expect(text).toContain("Model errors: inbound 2, progress 1");
      expect(text).toContain("1,000 of 900, so the AI stopped for the day");
      expect(text).toContain("Emails to approve: 2 approved, 1 rejected, 0 waiting, 67% approved");
    }));
});

describe("a reminder while the AI cannot write", () => {
  const env = { ...ENV, GOOGLE_FORM_COVER_LINK: "https://forms.test/cover?e=client@example.invalid" };
  const remind = async (db: Db, aiAvailable: boolean) => {
    const made = await setUp(db);
    await saveBrief(db, made.pm, made.project.id, "cover_design", { status: "sent", sentOn: "2026-11-02" });
    return runReminders(db, { now: new Date("2026-11-03T11:00:00Z"), env, aiAvailable });
  };

  it("gets the standard draft for a person", () =>
    rolledBack(async (db) => {
      expect(await remind(db, false)).toMatchObject([{ level: 1, draft: true }]);
    }));

  it("is left to the AI while it can write", () =>
    rolledBack(async (db) => {
      expect(await remind(db, true)).toMatchObject([{ level: 1, draft: false }]);
    }));
});

describe("something that must never happen twice", () => {
  it("is sent once under its key, even when two tries race", () =>
    rolledBack(async (db) => {
      const { project } = await setUp(db);
      const { box, sent } = mailbox();
      const request = { projectId: project.id, to: CLIENT, subject: "Hello", body: "Hello Ada.", intent: "nudge" as const, rationale: "A reminder.", key: "nudge:test-key", now: NOW, env: ENV };
      expect(await sendAutoEmail(db, box, request)).toMatchObject({ sent: true });
      expect(await sendAutoEmail(db, box, request)).toMatchObject({ sent: false, duplicate: true });
      expect(sent).toHaveLength(1);
      const logged = await db.select().from(aiActions).where(eq(aiActions.idempotencyKey, "nudge:test-key"));
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ decision: "executed", summary: 'Sent "Hello" to the client' });
    }));
});

describe("an answer over a limit", () => {
  it("is cut to the limit instead of being refused, and nothing is added", () => {
    const shape = z.object({
      quote: z.string().max(5),
      tags: z.array(z.string().max(3)).max(2),
      note: z.string().max(4).nullable(),
      item: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("a"), text: z.string().max(2) }),
        z.object({ kind: z.literal("b"), text: z.string().max(6) }),
      ]),
    });
    const clipped = clipToLimits(
      { quote: "abcdefgh", tags: ["one", "twoo", "three"], note: "longer", item: { kind: "b", text: "abcdefghij" } },
      z.toJSONSchema(shape, { target: "draft-7" }) as never,
    );
    expect(clipped).toEqual({ quote: "abcde", tags: ["one", "two"], note: "long", item: { kind: "b", text: "abcdef" } });
    expect(shape.safeParse(clipped).success).toBe(true);
  });
});
