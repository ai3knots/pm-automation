// Generalized IMAP + SMTP mailbox adapter supporting Gmail App Passwords and generic IMAP/SMTP hosts.
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";

import type { Mailbox } from "./index";

const FIRST_READ_DAYS = 3;

export type ImapMailboxConfig = {
  address: string;
  displayName?: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  username: string;
  password: string;
};

export function imapMailbox(config: ImapMailboxConfig): Mailbox {
  const auth = { user: config.username, pass: config.password };
  const fromHeader = config.displayName
    ? `${config.displayName} <${config.address}>`
    : config.address;

  return {
    address: config.address,

    async send({ messageId, to, subject, text, inReplyTo, files }) {
      const transport = nodemailer.createTransport({
        host: config.smtpHost,
        port: config.smtpPort,
        secure: config.smtpSecure,
        auth,
      });
      try {
        await transport.sendMail({
          from: fromHeader,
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
        host: config.imapHost,
        port: config.imapPort,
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
          const wanted = uids.filter((n) => n > (uid ?? 0));
          if (wanted.length > 0) {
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
