// The company mailbox from the command line.
//
//   npm run mail -- send --to you@example.com [--book "Title"]   send a test email
//   npm run mail -- check                                        read what has arrived
//   npm run mail -- watch                                        keep reading, every minute
//   npm run mail -- list                                         recent email on record
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import { createDb, createPool, type Db } from "../src/db/client";
import { checkMail, listEmails, sendEmail } from "../src/server/mail";
import { gmailMailbox } from "../src/server/mail/gmail";
import { listProjects } from "../src/server/projects";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { to: { type: "string" }, book: { type: "string" } },
});

type Row = Awaited<ReturnType<typeof listEmails>>[number];

function line(mail: Row) {
  const when = mail.occurredAt.toISOString().slice(0, 16).replace("T", " ");
  const notes = [
    mail.senderVerified === true && "sender verified",
    mail.senderVerified === false && "SENDER NOT VERIFIED",
    mail.automatic && "automatic",
    mail.heldBack && `text held back: ${mail.heldBack}`,
    mail.clientId && !mail.projectId && "client known, book not clear",
  ].filter(Boolean);
  const detail = notes.length ? `  [${notes.join("; ")}]` : "";
  return `${when}  ${mail.state.padEnd(13)} ${mail.address}  "${mail.subject}"${detail}`;
}

async function check(db: Db) {
  const taken = await checkMail(db, gmailMailbox());
  for (const mail of taken) console.log(line(mail));
  return taken.length;
}

async function main() {
  const pool = createPool();
  try {
    const db = createDb(pool);
    const command = positionals[0];
    if (command === "send") {
      if (!values.to) throw new Error("Say where to: --to someone@example.com");
      const book = values.book
        ? (await listProjects(db)).find((p) => p.bookTitle === values.book)
        : undefined;
      if (values.book && !book) throw new Error(`No project called "${values.book}"`);
      const sent = await sendEmail(db, gmailMailbox(), {
        to: values.to,
        projectId: book?.id,
        subject: book ? `Test message about ${book.bookTitle}` : "Test message from the CRM",
        text: "This is a test from your CRM. Reply to it, then run: npm run mail -- check",
      });
      console.log(line(sent));
    } else if (command === "check") {
      if ((await check(db)) === 0) console.log("Nothing new.");
    } else if (command === "watch") {
      console.log("Reading the mailbox every minute. Ctrl+C stops.");
      for (;;) {
        await check(db).catch((error) => console.error((error as Error).message));
        await new Promise((resolve) => setTimeout(resolve, 60_000));
      }
    } else if (command === "list") {
      for (const mail of (await listEmails(db)).reverse()) console.log(line(mail));
    } else {
      console.log("Use: npm run mail -- send --to <address> [--book <title>] | check | watch | list");
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
