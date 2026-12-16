// What goes out of the company mailbox, and what is made of what comes in.
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { clients, emails, timelineEntries } from "../src/db/schema";
import {
  checkMail,
  listUnmatchedEmails,
  mayEmail,
  type Mailbox,
  type Outgoing,
  placeEmail,
  sendEmail,
} from "../src/server/mail";
import { newText, parseMail, verdict } from "../src/server/mail/parse";
import { addManagedProject, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

function fakeMailbox(inbox: string[] = []) {
  const sent: Outgoing[] = [];
  const mailbox: Mailbox = {
    address: "company@example.com",
    send: async (mail) => void sent.push(mail),
    fetchAfter: async (uid) =>
      inbox
        .map((raw, index) => ({ uid: index + 1, raw: new TextEncoder().encode(raw) }))
        .filter((m) => m.uid > (uid ?? 0)),
  };
  return { mailbox, sent };
}

const raw = (headers: Record<string, string>, body = "Thank you, that works.") =>
  [...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), "", body].join("\r\n");

// Stored with capitals, as staff may type it.
async function clientEmail(db: Db, clientId: string) {
  const email = `${randomUUID()}@example.com`;
  await db.update(clients).set({ email: `A.${email}` }).where(eq(clients.id, clientId));
  return `a.${email}`;
}

const noted = async (db: Db, projectId: string) =>
  (await db.select().from(timelineEntries).where(eq(timelineEntries.projectId, projectId)))
    .filter((e) => e.kind === "email")
    .map((e) => e.summary);

describe("sending", () => {
  it("records what went, and notes it on the book without the text", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const to = await clientEmail(db, project.clientId);
      const { mailbox, sent } = fakeMailbox();
      const mail = await sendEmail(db, mailbox, {
        to: to.toUpperCase(),
        projectId: project.id,
        subject: "Your forms",
        text: "Here they are.",
      });
      expect(sent).toMatchObject([{ to, subject: "Your forms" }]);
      expect(mail).toMatchObject({ state: "sent", clientId: project.clientId });
      expect(await noted(db, project.id)).toEqual(['Email sent: "Your forms"']);
    }));

  it("sends files with it, and says so on the book", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const to = await clientEmail(db, project.clientId);
      const { mailbox, sent } = fakeMailbox();
      const cover = { name: "cover concept.jpg", contentType: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) };
      await sendEmail(db, mailbox, { to, projectId: project.id, subject: "Your cover concept", text: "Here it is.", files: [cover] });
      expect(sent).toMatchObject([{ to, files: [cover] }]);
      expect(await noted(db, project.id)).toEqual(['Email sent: "Your cover concept" (1 file attached)']);
      const big = { ...cover, bytes: new Uint8Array(21 * 1024 * 1024) };
      await expect(
        sendEmail(db, mailbox, { to, subject: "Too big", text: "Here.", files: [big] }),
      ).rejects.toMatchObject({ status: 400 });
      expect(sent).toHaveLength(1);
    }));

  it("refuses an address off the list, and anything that must never be stored", () =>
    rolledBack(async (db) => {
      const { mailbox, sent } = fakeMailbox();
      const env = { EMAIL_ALLOWLIST: "me@example.com, @example.org" };
      expect(mayEmail("anyone@anywhere.test", {})).toBe(true);
      expect(mayEmail("ME@example.com", env)).toBe(true);
      expect(mayEmail("you@example.org", env)).toBe(true);
      await expect(
        sendEmail(db, mailbox, { to: "you@example.com", subject: "Hi", text: "Hi" }, { env }),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        sendEmail(db, mailbox, { to: "me@example.com", subject: "Hi", text: "Your password is x" }),
      ).rejects.toMatchObject({ status: 400 });
      expect(sent).toEqual([]);
    }));
});

describe("reading", () => {
  it("places a client's reply on their book, once, and says whether the sender was proven", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const from = await clientEmail(db, project.clientId);
      const { mailbox } = fakeMailbox([
        raw(
          {
            "Authentication-Results": "mx.google.com; dkim=pass; spf=pass; dmarc=pass",
            From: `Author <${from}>`,
            Subject: "Re: Your forms",
            "Message-ID": "<one@example.com>",
          },
          "Done.\r\n\r\nOn Mon, someone wrote:\r\n> Please never send passwords by email",
        ),
      ]);
      expect(await checkMail(db, mailbox)).toMatchObject([
        { state: "received", projectId: project.id, senderVerified: true, body: "Done.", heldBack: null },
      ]);
      expect(await checkMail(db, mailbox)).toEqual([]);
      expect(await noted(db, project.id)).toEqual(["Email received from the client"]);
    }));

  it("knows a client by their address with a plus tag, and a reply in our thread from another address", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const to = await clientEmail(db, project.clientId);
      const out = fakeMailbox();
      const sent = await sendEmail(db, out.mailbox, { to, projectId: project.id, subject: "Your cover", text: "Here." });
      const [local, domain] = to.split("@");
      const verified = "mx.google.com; dkim=pass; spf=pass; dmarc=pass";
      const { mailbox } = fakeMailbox([
        raw({ "Authentication-Results": verified, From: `${local}+books@${domain}`, Subject: "Hi", "Message-ID": "<tag@example.com>" }),
        raw({
          "Authentication-Results": verified,
          From: "assistant@elsewhere.test",
          Subject: "Re: Your cover",
          "Message-ID": "<thread@example.com>",
          References: `<older@example.com> ${sent.messageId}`,
        }),
      ]);
      expect(await checkMail(db, mailbox)).toMatchObject([
        { state: "received", clientId: project.clientId, projectId: project.id, senderVerified: true },
        { state: "received", clientId: project.clientId, projectId: project.id, senderVerified: false },
      ]);
      expect(await noted(db, project.id)).toContain("Email received from the client (the sender could not be verified)");
    }));

  it("keeps the text of unmatched mail, and lets a person place it on a book", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addManagedProject(db);
      const { mailbox } = fakeMailbox([
        raw({ From: "stranger@example.net", Subject: "About my book", "Message-ID": "<lost@example.com>" }),
      ]);
      const [mail] = await checkMail(db, mailbox);
      expect(mail).toMatchObject({ state: "unmatched", body: "Thank you, that works.", clientId: null });
      expect((await listUnmatchedEmails(db)).map((m) => m.id)).toContain(mail.id);

      await placeEmail(db, pm, mail.id, { projectId: project.id });
      const [placed] = await db.select().from(emails).where(eq(emails.id, mail.id));
      expect(placed).toMatchObject({ state: "received", clientId: project.clientId, projectId: project.id });
      expect(await noted(db, project.id)).toEqual([
        `Email received from stranger@example.net (placed on this book by ${pm.name})`,
      ]);
      await expect(placeEmail(db, pm, mail.id, { projectId: project.id })).rejects.toMatchObject({ status: 409 });
    }));

  it("keeps no text of a password, from a client or a stranger", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const from = await clientEmail(db, project.clientId);
      const { mailbox } = fakeMailbox([
        raw({ From: from, Subject: "Account", "Message-ID": "<two@example.com>" }, "My password is hunter2"),
        raw({ From: "stranger@example.net", Subject: "Hello", "Message-ID": "<three@example.com>" }),
      ]);
      await checkMail(db, mailbox);
      const stored = await db.select().from(emails);
      // Masked, so the rest of what they wrote can still be read.
      expect(stored.find((m) => m.messageId === "<two@example.com>")).toMatchObject({
        subject: "Account",
        body: "[withheld: a password or login]",
        heldBack: "a password or login",
      });
      // Kept, so a person can read it and place it on the right book.
      expect(stored.find((m) => m.messageId === "<three@example.com>")).toMatchObject({
        state: "unmatched",
        body: "Thank you, that works.",
        clientId: null,
      });
      expect(JSON.stringify(stored)).not.toContain("hunter2");
    }));

  it("marks mail of ours that could not be delivered", () =>
    rolledBack(async (db) => {
      const { project } = await addManagedProject(db);
      const to = await clientEmail(db, project.clientId);
      const first = fakeMailbox();
      const sent = await sendEmail(db, first.mailbox, {
        to,
        projectId: project.id,
        subject: "Your forms",
        text: "Here they are.",
      });
      const notice = fakeMailbox([
        raw({
          From: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
          Subject: "Delivery Status Notification (Failure)",
          "Message-ID": "<four@example.com>",
          "X-Failed-Recipients": to,
        }),
      ]);
      await checkMail(db, notice.mailbox);
      const [after] = await db.select().from(emails).where(eq(emails.id, sent.id));
      expect(after.state).toBe("bounced");
      expect(await noted(db, project.id)).toContain('Email could not be delivered: "Your forms"');
    }));

  it("trusts only Gmail's verdict, and tells an automatic reply from a person's", async () => {
    expect(verdict("mx.google.com; dmarc=fail header.from=example.com")).toBe(false);
    expect(verdict("mail.sender.test; dmarc=pass")).toBeNull();
    expect(newText("Yes\n> old\nOn Tue, 8 Dec, Company <a@b.com>\nwrote:\nold")).toBe("Yes");
    const away = await parseMail(raw({ From: "a@example.com", "Auto-Submitted": "auto-replied" }));
    expect(away).toMatchObject({ automatic: true, bounce: null });
  });
});
