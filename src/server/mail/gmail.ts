// The company mailbox over SMTP and IMAP, signed in with an app password.
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";

import { AppError } from "../errors";
import type { Mailbox } from "./index";

/** How far back the very first reading goes. */
const FIRST_READ_DAYS = 3;

export function gmailMailbox(env: Record<string, string | undefined> = process.env): Mailbox {
  const user = env.MAIL_USER?.trim();
  const pass = env.MAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!user || !pass) throw new AppError(503, "Email is not set up: MAIL_USER and MAIL_APP_PASSWORD");
  const auth = { user, pass };

  return {
    address: user,

    async send({ messageId, to, subject, text, inReplyTo, files }) {
      const transport = nodemailer.createTransport({
        host: env.SMTP_HOST || "smtp.gmail.com",
        port: Number(env.SMTP_PORT || 465),
        secure: true,
        auth,
      });
      try {
        await transport.sendMail({
          from: user,
          to,
          subject,
          text,
          messageId,
          ...(files?.length
            ? {
                attachments: files.map((f) => ({
                  filename: f.name,
                  content: Buffer.from(f.bytes),
                  contentType: f.contentType,
                })),
              }
            : {}),
          ...(inReplyTo ? { inReplyTo, references: inReplyTo } : {}),
        });
      } finally {
        transport.close();
      }
    },

    async fetchAfter(uid) {
      const client = new ImapFlow({
        host: env.IMAP_HOST || "imap.gmail.com",
        port: Number(env.IMAP_PORT || 993),
        secure: true,
        auth,
        logger: false,
      });
      await client.connect();
      const found: { uid: number; raw: Uint8Array }[] = [];
      try {
        const lock = await client.getMailboxLock("INBOX");
        try {
          const since = new Date(Date.now() - FIRST_READ_DAYS * 86_400_000);
          const uids = (await client.search(uid ? { uid: `${uid + 1}:*` } : { since }, { uid: true })) || [];
          // "n:*" always includes the newest message, even one already read.
          const wanted = uids.filter((n) => n > (uid ?? 0));
          if (wanted.length > 0) {
            // Reading this way leaves the message unread in the mailbox.
            for await (const message of client.fetch(wanted, { source: true }, { uid: true })) {
              if (message.source) found.push({ uid: message.uid, raw: message.source });
            }
          }
        } finally {
          lock.release();
        }
      } finally {
        await client.logout();
      }
      return found.sort((a, b) => a.uid - b.uid);
    },
  };
}
