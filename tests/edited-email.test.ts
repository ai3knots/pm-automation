// An email a person changed before approving goes out as they left it. The mailbox is a fake.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentProposals, emails } from "../src/db/schema";
import { decideProposal } from "../src/server/agent/proposals";
import type { Outgoing } from "../src/server/mail";
import { addManagedProject, setupTestDb } from "./helpers";

const box = vi.hoisted(() => ({ sent: [] as Outgoing[], down: false }));
vi.mock("../src/server/mail/gmail", () => ({
  gmailMailbox: () => ({
    address: "team@example.invalid",
    fetchAfter: async () => [],
    send: async (mail: Outgoing) => {
      if (box.down) throw new Error("mail server is down");
      box.sent.push(mail);
    },
  }),
}));

const rolledBack = setupTestDb();
const TO = "author@example.invalid";
let allowed: string | undefined;
beforeEach(() => {
  allowed = process.env.EMAIL_ALLOWLIST;
  process.env.EMAIL_ALLOWLIST = TO;
  box.sent = [];
  box.down = false;
});
afterEach(() => {
  if (allowed === undefined) delete process.env.EMAIL_ALLOWLIST;
  else process.env.EMAIL_ALLOWLIST = allowed;
});

describe("an edited email", () => {
  it("is sent in the person's words, and keeps them if the mail server is down", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const payload = { kind: "email_draft" as const, to: TO, subject: "Your cover", text: "The cover is late.", reason: "x", ai: true };
      const [proposal] = await db.insert(agentProposals).values({ source: "system", projectId: project.id, payload }).returning();
      const read = async () => (await db.select().from(agentProposals).where(eq(agentProposals.id, proposal.id)))[0];

      box.down = true;
      const edits = { text: "The cover comes on Friday." };
      await expect(decideProposal(db, pm, proposal.id, { decision: "approve", edits })).rejects.toThrow("did not take it");
      expect(await read()).toMatchObject({ status: "pending", payload: edits, editedFrom: { text: "The cover is late." } });

      box.down = false;
      await decideProposal(db, pm, proposal.id, { decision: "approve" });
      expect(box.sent).toHaveLength(1);
      expect(box.sent[0]).toMatchObject({ to: TO, subject: "Your cover", text: expect.stringContaining("The cover comes on Friday.") });
      expect(box.sent[0].text).not.toContain("late");
      expect(await read()).toMatchObject({ status: "approved", editedFrom: { text: "The cover is late." } });
      const saved = await db.select().from(emails).where(eq(emails.projectId, project.id));
      expect(saved.map((e) => e.state)).toContain("sent");
    }));

  it("cannot be sent while a gap is left in it", () =>
    rolledBack(async (db) => {
      const { project, pm } = await addManagedProject(db);
      const blanks = ["[price]", "[how long it takes]"];
      const payload = { kind: "email_draft" as const, to: TO, subject: "Your website", text: "It is [price] and takes [how long it takes].", reason: "x", ai: true, blanks };
      const [proposal] = await db.insert(agentProposals).values({ source: "system", projectId: project.id, payload }).returning();
      const approve = (text?: string) => decideProposal(db, pm, proposal.id, { decision: "approve", ...(text && { edits: { text } }) });

      await expect(approve()).rejects.toThrow("Fill in [price] and [how long it takes]");
      await expect(approve("It is $450 and takes [how long it takes].")).rejects.toThrow("Fill in [how long it takes]");
      expect(box.sent).toHaveLength(0);
      await approve("It is $450 and takes two weeks.");
      expect(box.sent[0].text).toContain("It is $450 and takes two weeks.");
    }));
});
