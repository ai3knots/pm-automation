// The Google Forms from the command line.
//
//   npm run forms -- check                          take in new submissions
//   npm run forms -- watch                          keep checking, every minute
//   npm run forms -- accept --response <id> --by <your staff email>
//                                                   vouch for a held sales handoff
//   npm run forms -- send --book "Title"            email the client their form links
//   npm run forms -- links --book "Title"           the form links for a book's client
//   npm run forms -- list                           recent submissions
//   npm run forms -- place --response <id> --book "Title"   put an unmatched one on a book
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import { eq } from "drizzle-orm";

import { createDb, createPool, type Db } from "../src/db/client";
import { clients } from "../src/db/schema";
import { BRIEF_TYPE_LABELS, BRIEF_TYPES } from "../src/lib/intake";
import { checkForms, formLink, placeResponse, recentResponses } from "../src/server/forms";
import { googleForms } from "../src/server/forms/google";
import { acceptHandoff, checkHandoffs, type HandoffResult, recentHandoffs } from "../src/server/forms/handoff";
import { sendFormLinks, type SendResult } from "../src/server/forms/send";
import type { Mailbox } from "../src/server/mail";
import { gmailMailbox } from "../src/server/mail/gmail";
import { listProjects } from "../src/server/projects";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { book: { type: "string" }, response: { type: "string" }, by: { type: "string" } },
});

async function book(db: Db) {
  if (!values.book) throw new Error('Say which book: --book "Title"');
  const found = (await listProjects(db)).find((p) => p.bookTitle === values.book);
  if (!found) throw new Error(`No project called "${values.book}"`);
  return found;
}

const missingLine = (filed: { missing: string[]; unread: string[] }) =>
  [
    filed.missing.length ? `    still missing: ${filed.missing.join("; ")}` : "    all required answers are in",
    ...(filed.unread.length ? [`    could not read: ${filed.unread.join("; ")}`] : []),
  ].join("\n");

function mailbox(): Mailbox | undefined {
  try {
    return gmailMailbox();
  } catch {
    return undefined;
  }
}

const emailLine = (email: SendResult) =>
  "sent" in email
    ? `    emailed: ${email.sent.map((type) => BRIEF_TYPE_LABELS[type]).join("; ")}`
    : `    not emailed: ${email.held}`;

function handoffLine(result: HandoffResult) {
  if (result.state === "held") return `Sales handoff HELD, id ${result.id}\n    ${result.reason}`;
  if (result.state === "changed") return "A sales handoff was changed after its project was made";
  return [
    `Sales handoff -> new project "${result.bookTitle}"`,
    ...result.notes.map((note) => `    ${note}`),
    emailLine(result.email),
  ].join("\n");
}

async function check(db: Db) {
  const source = googleForms();
  // Handoffs first, so a new client's forms find their book.
  const handoffs = await checkHandoffs(db, source, { mailbox: mailbox() });
  for (const result of handoffs) console.log(handoffLine(result));
  const taken = await checkForms(db, source);
  const titles = new Map((await listProjects(db)).map((p) => [p.id, p.bookTitle]));
  for (const result of taken) {
    const where = result.projectId ? titles.get(result.projectId) : `NOT PLACED, id ${result.id}`;
    console.log(`${BRIEF_TYPE_LABELS[result.form]} from ${result.email ?? "no email"} -> ${where}`);
    if (result.filed) console.log(missingLine(result.filed));
  }
  return handoffs.length + taken.length;
}

async function main() {
  const pool = createPool();
  try {
    const db = createDb(pool);
    const command = positionals[0];
    if (command === "check") {
      if ((await check(db)) === 0) console.log("Nothing new.");
    } else if (command === "watch") {
      console.log("Checking the forms every minute. Ctrl+C stops.");
      for (;;) {
        await check(db).catch((error) => console.error((error as Error).message));
        await new Promise((resolve) => setTimeout(resolve, 60_000));
      }
    } else if (command === "accept") {
      if (!values.response || !values.by) throw new Error("Say which and who: --response <id> --by <your staff email>");
      console.log(handoffLine(await acceptHandoff(db, values.response, values.by, { mailbox: mailbox() })));
    } else if (command === "send") {
      console.log(emailLine(await sendFormLinks(db, mailbox(), (await book(db)).id)));
    } else if (command === "links") {
      const project = await book(db);
      const [client] = await db
        .select({ email: clients.email })
        .from(clients)
        .where(eq(clients.id, project.clientId));
      if (!client.email) throw new Error("This client has no email address");
      for (const type of BRIEF_TYPES) {
        console.log(`${BRIEF_TYPE_LABELS[type]}:\n  ${formLink(type, client.email) ?? "not set up"}`);
      }
    } else if (command === "list") {
      const titles = new Map((await listProjects(db)).map((p) => [p.id, p.bookTitle]));
      for (const row of (await recentHandoffs(db)).reverse()) {
        const when = row.submittedAt.toISOString().slice(0, 16).replace("T", " ");
        const outcome = row.projectId ? titles.get(row.projectId) : `HELD: ${row.held}`;
        console.log(`${when}  ${row.id}  Sales handoff  ${outcome}`);
      }
      for (const row of (await recentResponses(db)).reverse()) {
        const when = row.submittedAt.toISOString().slice(0, 16).replace("T", " ");
        const where = row.projectId ? titles.get(row.projectId) : "NOT PLACED";
        console.log(`${when}  ${row.id}  ${BRIEF_TYPE_LABELS[row.form]}  ${row.email ?? "no email"}  ${where}`);
      }
    } else if (command === "place") {
      if (!values.response) throw new Error("Say which: --response <id>");
      console.log(missingLine(await placeResponse(db, values.response, (await book(db)).id)));
    } else {
      console.log("Use: npm run forms -- check | watch | accept --response <id> --by <email> | send --book <title> | links --book <title> | list | place --response <id> --book <title>");
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
