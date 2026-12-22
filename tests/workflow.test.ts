// Where staff were blocked: emailing the client from a card, comment files sent to the
// client, a handoff with no cover, scheduling June's calls, and client work in review.
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { addClientWork } from "../scripts/client-work";
import type { Db } from "../src/db/client";
import { attachments, clients, emails, scheduledCalls, timelineEntries } from "../src/db/schema";
import { textComment } from "../src/lib/comment-doc";
import { changeScheduledCall } from "../src/server/ai/autopilot";
import { addAttachment, listAttachments, markAttachmentSent } from "../src/server/attachments";
import { addComment, deleteComment } from "../src/server/comments";
import { keepFile } from "../src/server/files/registry";
import { approveSpokenPromises, confirmHandoff, getHandoff, saveHandoff } from "../src/server/handoff";
import type { Mailbox, Outgoing } from "../src/server/mail";
import { emailClient, NOT_ALLOWED } from "../src/server/mail/client";
import { getMyWork } from "../src/server/my-work";
import { listProjectClientFiles } from "../src/server/project-files";
import { listProjectCalls, nextBusinessDayWindow, scheduleCall } from "../src/server/scheduled-calls";
import { updateTask } from "../src/server/tasks";
import { addManagedProject, addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

function fakeMailbox() {
  const sent: Outgoing[] = [];
  const mailbox: Mailbox = {
    address: "company@example.com",
    send: async (mail) => void sent.push(mail),
    fetchAfter: async () => [],
  };
  return { mailbox, sent };
}

async function withEmail(db: Db, clientId: string) {
  const email = `${randomUUID()}@example.com`;
  await db.update(clients).set({ email }).where(eq(clients.id, clientId));
  return email;
}

describe("emailing the client from the CRM", () => {
  it("sends a card's file to the address on the client's record, and marks it sent", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const to = await withEmail(db, project.clientId);
      const cover = await addClientWork(db, pm, project.id, { type: "cover" });
      const file = await addAttachment(db, pm, cover.id, { name: "front.png", bytes: new Uint8Array([1, 2, 3]) });
      const { mailbox, sent } = fakeMailbox();

      const result = await emailClient(db, mailbox, pm, project.id, {
        subject: "Your cover for Test Book",
        text: "Here it is.",
        attachmentIds: [file.id],
      });
      expect(sent).toMatchObject([{ to, subject: "Your cover for Test Book", files: [{ name: "front.png" }] }]);
      expect(result.markedSent).toEqual([file.id]);
      const [row] = await db.select().from(attachments).where(eq(attachments.id, file.id));
      expect(row.sentToClientById).toBe(pm.id);
      const [mail] = await db.select().from(emails).where(eq(emails.id, result.id));
      expect(mail).toMatchObject({ state: "sent", address: to, projectId: project.id, automatic: false });
    }));

  it("refuses someone off the account team, an address not allowed, and a file from another book", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await withEmail(db, project.clientId);
      const other = await addManagedProject(db, "Other Book");
      const elsewhere = await addClientWork(db, other.pm, other.project.id, { type: "cover" });
      const file = await addAttachment(db, other.pm, elsewhere.id, { name: "x.png", bytes: new Uint8Array([1]) });
      const outsider = await addStaff(db, "am");
      const { mailbox, sent } = fakeMailbox();
      const input = { subject: "Hello", text: "Hi." };

      await expect(emailClient(db, mailbox, outsider, project.id, input)).rejects.toMatchObject({ status: 403 });
      await expect(
        emailClient(db, mailbox, pm, project.id, input, { env: { EMAIL_ALLOWLIST: "@nowhere.test" } }),
      ).rejects.toMatchObject({ status: 409, message: NOT_ALLOWED });
      await expect(
        emailClient(db, mailbox, pm, project.id, { ...input, attachmentIds: [file.id] }),
      ).rejects.toMatchObject({ status: 404 });
      expect(sent).toEqual([]);
    }));
});

describe("files with a comment", () => {
  it("can be marked sent, and stay on the card when the comment is deleted", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const cover = await addClientWork(db, pm, project.id, { type: "cover" });
      const comment = await addComment(db, pm, cover.id, { body: textComment([{ type: "text", text: "Draft" }]) });
      const sentFile = await addAttachment(db, pm, cover.id, {
        name: "draft.png",
        bytes: new Uint8Array([1]),
        commentId: comment.id,
      });
      const other = await addAttachment(db, pm, cover.id, {
        name: "notes.png",
        bytes: new Uint8Array([2]),
        commentId: comment.id,
      });
      expect((await listAttachments(db, pm, cover.id)).every((f) => f.canMarkSent)).toBe(true);
      await markAttachmentSent(db, pm, sentFile.id, { sent: true });

      await deleteComment(db, pm, comment.id);
      const left = await listAttachments(db, pm, cover.id);
      expect(left.map((f) => f.id)).toEqual([sentFile.id]);
      expect(left[0]).toMatchObject({ commentId: null, sentToClientAt: expect.any(String) });
      const [gone] = await db.select().from(attachments).where(eq(attachments.id, other.id));
      expect(gone.removedAt).not.toBeNull();
    }));
});

describe("the handoff", () => {
  it("asks which brief forms sales sent, and decides each one", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const value = async () => (await getHandoff(db, project.id)).fields.find((f) => f.key === "briefForms")?.value;
      expect(await value()).toBeNull();
      await saveHandoff(db, pm, project.id, { forms: { cover_design: "sent", illustration: "not_sent" } });
      expect(await value()).toBeNull();
      expect((await getHandoff(db, project.id)).forms).toMatchObject({ cover_design: "sent", illustration: "not_sent", editing_proofreading: null });
      await saveHandoff(db, pm, project.id, {
        forms: { editing_proofreading: "received", formatting_publishing: "not_sent" },
      });
      expect(await value()).toContain("Book Cover Design Brief: Sent to the client");
    }));

  it("keeps the cleared promises when only the date changes", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await saveHandoff(db, pm, project.id, { promises: ["Two cover concepts"] });
      await approveSpokenPromises(db, pm, project.id, { promises: ["Two cover concepts"] });

      await saveHandoff(db, pm, project.id, { targetDate: "2031-03-01", dateFlexibility: "fixed", clientExpectations: "Fast" });
      let handoff = await getHandoff(db, project.id);
      expect(handoff).toMatchObject({ promisesDecided: true, spokenPromises: ["Two cover concepts"] });

      await saveHandoff(db, pm, project.id, { promises: ["Two cover concepts", "A free bookmark"] });
      handoff = await getHandoff(db, project.id);
      expect(handoff).toMatchObject({ promisesDecided: false, spokenPromises: [] });
    }));

  it("does not ask for the welcome call, and cannot be accepted until sales has answered", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const { missing } = await getHandoff(db, project.id);
      expect(missing).toContain("Brief Forms Sent");
      expect(missing.join()).not.toMatch(/welcome call/i);
      await expect(confirmHandoff(db, pm, project.id)).rejects.toMatchObject({ status: 400 });
    }));
});

describe("scheduling June's calls", () => {
  const NOW = new Date("2026-11-04T15:00:00Z");

  it("lets the PM schedule a call for the next business day, approved by them", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      await db.update(clients).set({ timeZone: "America/New_York" }).where(eq(clients.id, project.clientId));
      const made = await scheduleCall(db, pm, project.id, { flow: "welcome_call" }, { now: NOW, env: {} });
      const window = nextBusinessDayWindow(NOW, "America/New_York", {})!;
      expect(made).toMatchObject({
        earliestAt: window.earliestAt.toISOString(),
        latestAt: window.latestAt.toISOString(),
      });
      // Thursday 5 November, 09:00 in New York.
      expect(made.earliestAt).toBe("2026-11-05T14:00:00.000Z");
      const [row] = await db.select().from(scheduledCalls).where(eq(scheduledCalls.id, made.id));
      expect(row).toMatchObject({ state: "queued", approvedById: pm.id, flow: "welcome_call" });
      const listed = await listProjectCalls(db, pm, project.id);
      expect(listed).toMatchObject({ canSchedule: true, timeZone: "America/New_York", calls: [{ id: made.id }] });
      expect((await db.select().from(timelineEntries).where(eq(timelineEntries.projectId, project.id))).map((e) => e.summary))
        .toContainEqual(expect.stringContaining("Call with June scheduled: Welcome call"));

      await expect(scheduleCall(db, pm, project.id, { flow: "welcome_call" }, { now: NOW })).rejects.toMatchObject({
        status: 409,
      });
    }));

  it("lets the account team, not others, release or cancel a held call", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const outsider = await addStaff(db, "am");
      await expect(scheduleCall(db, outsider, project.id, { flow: "status_update" })).rejects.toMatchObject({
        status: 403,
      });
      const [held] = await db
        .insert(scheduledCalls)
        .values({
          projectId: project.id,
          flow: "status_update",
          state: "held",
          earliestAt: new Date(NOW.getTime() - 60_000),
          latestAt: new Date(NOW.getTime() + 3_600_000),
        })
        .returning();
      await expect(changeScheduledCall(db, outsider, held.id, { action: "release" }, NOW)).rejects.toMatchObject({
        status: 403,
      });
      expect(await changeScheduledCall(db, pm, held.id, { action: "release" }, NOW)).toEqual({ state: "queued" });
      expect(await changeScheduledCall(db, pm, held.id, { action: "cancel" }, NOW)).toEqual({ state: "cancelled" });
    }));
});

describe("client work in review", () => {
  it("is listed on the PM's My work as ready to send", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const cover = await addClientWork(db, pm, project.id, { type: "cover" });
      expect((await getMyWork(db, pm)).inReview).toEqual([]);
      await updateTask(db, pm, cover.id, { stage: "review" });
      expect((await getMyWork(db, pm)).inReview).toMatchObject([
        { id: cover.id, projectId: project.id, title: "Cover", bookTitle: "Test Book" },
      ]);
      const outsider = await addStaff(db, "am");
      expect((await getMyWork(db, outsider)).inReview).toEqual([]);
    }));
});

describe("files from the client", () => {
  it("lists what they sent on this book or on no book, but not our own versions", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const kept = (name: string, projectId: string | null, source: "email" | "version") =>
        keepFile(db, {
          clientId: project.clientId,
          projectId,
          source,
          sourceRef: randomUUID(),
          name,
          contentType: "image/png",
          receivedAt: new Date(),
          bytes: new Uint8Array([1, 2]),
        });
      await kept("manuscript.png", project.id, "email");
      await kept("loose.png", null, "email");
      await kept("ours.png", project.id, "version");
      const files = await listProjectClientFiles(db, project.id);
      expect(files.map((f) => f.name).toSorted()).toEqual(["loose.png", "manuscript.png"]);
      expect(files.every((f) => f.stored)).toBe(true);
    }));
});
