// The CRM's background worker. One loop that takes in the Google Forms and the mail,
// and raises reminders for what has waited too long. Reminders are cards, and emails are
// drafts for a person to approve, unless the AI autopilot is switched on (AI_AUTONOMY=true and
// the admin's master switch): then it may send some by itself, only inside the safety checks.
//
//   npm run worker                 keep running, every minute
//   npm run worker -- --once       one round, then stop
//
// The AI is paused for a while after a run of errors from the model, and stops for the day once
// the day's token budget (AI_DAILY_TOKEN_BUDGET) is used; reminders then get the standard draft.
//
// Only one worker runs against a database at a time: a second one says so and stops.
// While it runs it touches /tmp/pm-worker-heartbeat (or WORKER_HEARTBEAT_FILE), which
// is what the Docker health check reads.
import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { createDb, createPool, type Db } from "../src/db/client";
import { afterAnswer, aiAvailability, dailyTokenBudget, freshBreaker, isPaused } from "../src/lib/ai-guard";
import { checkFormsOnce } from "../src/server/forms";
import { googleForms } from "../src/server/forms/google";
import { checkHandoffs } from "../src/server/forms/handoff";
import { analyseChanged } from "../src/server/ai/analyse";
import { briefChanged } from "../src/server/ai/analyst";
import { readCardBriefs } from "../src/server/ai/card-briefs";
import { afterCalls } from "../src/server/ai/after-call";
import { planCalls } from "../src/server/ai/calls";
import { handleNewMail, handleNewReminders } from "../src/server/ai/outreach";
import { collectCalls, placeDueCalls } from "../src/server/agent/dial";
import { readNewFiles } from "../src/server/agent/job-runners";
import { sweepJobs } from "../src/server/agent/jobs";
import { expireStaleProposals } from "../src/server/agent/proposals";
import { registerSentVersions } from "../src/server/files/versions";
import { sendCallFollowUps } from "../src/server/ai/follow-ups";
import { defaultServices } from "../src/server/agent/services";
import { elevenLabsDialer } from "../voice/dialer";
import { assignChanged } from "../src/server/ai/assign";
import { coordinateChanged, pilotNewMail, pilotProgressChanged } from "../src/server/ai/harness";
import { progressChanged } from "../src/server/ai/progress";
import { aiConfig, geminiProvider, guardedProvider } from "../src/server/ai/provider";
import { tokensUsedOn } from "../src/server/ai/usage";
import { checkMailOnce, type Mailbox, syncAllMailboxes } from "../src/server/mail";
import { gmailMailbox } from "../src/server/mail/gmail";
import { runReminders } from "../src/server/reminders";
import { type Job, runJobs } from "../src/server/worker-jobs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { values } = parseArgs({ options: { once: { type: "boolean" } } });
const LOCK = 84720013;
const every = Math.max(10, Number(process.env.WORKER_INTERVAL_SECONDS) || 60) * 1000;
const heartbeat = process.env.WORKER_HEARTBEAT_FILE || join(tmpdir(), "pm-worker-heartbeat");

const log = (line: string) => console.log(`${new Date().toISOString()}  ${line}`);

/** A service that is not set up is left out, and said so once. */
function optional<T>(name: string, make: () => T): T | undefined {
  try {
    return make();
  } catch (error) {
    log(`${name} is not set up, so it is skipped (${(error as Error).message})`);
    return undefined;
  }
}

function jobs(db: Db): Job[] {
  const mailbox: Mailbox | undefined = optional("Email", () => gmailMailbox());
  const forms = optional("Google Forms", () => googleForms());
  const config = aiConfig();
  const model = config.enabled ? optional("The AI (Gemini)", () => geminiProvider()) : undefined;

  // Every answer from the model is counted: five errors in a row pause the AI for a while.
  let breaker = freshBreaker();
  const ai = model
    ? guardedProvider(model, {
        paused: () => isPaused(breaker, Date.now()),
        onAnswer: (ok) => {
          const was = isPaused(breaker, Date.now());
          breaker = afterAnswer(breaker, ok, Date.now());
          if (!was && isPaused(breaker, Date.now())) log("The AI had several errors in a row, so it is paused for a while");
        },
      })
    : undefined;

  // Whether the AI jobs may run now. Why not is said once, when it changes.
  let lastWhy: string | null = null;
  const aiReady = async () => {
    if (!ai) return false;
    const state = aiAvailability({ configured: true, breaker, usedToday: await tokensUsedOn(db), budget: dailyTokenBudget(), now: Date.now() });
    const why = state.ok ? null : state.why;
    if (why && why !== lastWhy) log(why);
    lastWhy = why;
    return state.ok;
  };
  /** An AI job that does nothing while the AI is paused or out of budget. */
  const aiJob = (name: string, run: (provider: NonNullable<typeof ai>) => Promise<string | null>): Job[] =>
    ai ? [{ name, run: async () => ((await aiReady()) ? run(ai) : null) }] : [];
  const writing = (provider: NonNullable<typeof ai>) => ({
    db,
    provider,
    config,
    mailbox: mailbox ? () => mailbox : null,
    env: process.env,
    now: new Date(),
  });
  const failures = (results: { result?: { status: string }; outcome?: { status: string } }[]) =>
    results.filter((r) => (r.result ?? r.outcome)?.status === "failed").length;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const unifiedHarness = process.env.AI_HARNESS_PILOT === "true" && process.env.AI_HARNESS_MODE !== "pilot";
  const pilotHarness = process.env.AI_HARNESS_PILOT === "true" && process.env.AI_HARNESS_MODE === "pilot";

  return [
    ...(forms
      ? [
          {
            name: "forms",
            run: async () => {
              // Handoffs first, so a new client's forms find their book.
              const handoffs = await checkHandoffs(db, forms, { mailbox });
              const taken = (await checkFormsOnce(db, forms)) ?? [];
              const total = handoffs.length + taken.length;
              return total > 0 ? `${total} new submission${total === 1 ? "" : "s"} taken in` : null;
            },
          },
        ]
      : []),
    {
      name: "mail",
      run: async () => {
        const synced = await syncAllMailboxes(db);
        if (synced.length > 0) {
          const total = synced.reduce((n, r) => n + r.ingested, 0);
          const errors = synced.filter((r) => r.error).length;
          if (total === 0 && errors === 0) return null;
          return `${total} new email${total === 1 ? "" : "s"} read across ${synced.length} mailbox${synced.length === 1 ? "" : "es"}${errors ? ` (${errors} failed)` : ""}`;
        }
        if (!mailbox) return null;
        const taken = (await checkMailOnce(db, mailbox)) ?? [];
        return taken.length > 0 ? `${taken.length} new email${taken.length === 1 ? "" : "s"} read` : null;
      },
    },
    ...aiJob("ai", async (ai) => {
      const briefed = await briefChanged(db, ai, config);
      if (unifiedHarness) {
        return briefed.length > 0 ? `${briefed.length} briefing${briefed.length === 1 ? "" : "s"} written` : null;
      }
      const read = await analyseChanged(db, ai, config);
      const made = read.reduce((n, r) => n + (r.outcome.status === "done" ? r.outcome.suggestions : 0), 0);
      const failed = read.filter((r) => r.outcome.status === "failed").length;
      const notes = briefed.length > 0 ? `${briefed.length} briefing${briefed.length === 1 ? "" : "s"} written. ` : "";
      if (read.length === 0) return notes ? notes.trim() : null;
      return `${notes}read ${read.length} book${read.length === 1 ? "" : "s"}, ${made} suggestion${made === 1 ? "" : "s"} to look at${failed ? `, ${failed} failed` : ""}`;
    }),
    // What the client said in their brief, written into the cards that depend on it.
    ...aiJob("card briefs", async (ai) => {
      const read = await readCardBriefs(db, ai, config);
      const written = read.filter((r) => r.status === "written").length;
      const failed = read.filter((r) => r.status === "failed").length;
      if (written === 0 && failed === 0) return null;
      return `${plural(written, "card")} given what the client said in their brief${failed ? `, ${failed} failed` : ""}`;
    }),
    // Suggestions about a card that has moved on, or that waited a week, leave the inbox.
    {
      name: "suggestions",
      run: async () => {
        const expired = await expireStaleProposals(db);
        return expired > 0 ? `${plural(expired, "suggestion")} withdrawn, as the card has moved on or it waited too long` : null;
      },
    },
    {
      name: "reminders",
      run: async () => {
        // While the AI cannot write, each reminder gets the standard draft for a person.
        const raised = await runReminders(db, { aiAvailable: await aiReady() });
        const drafts = raised.filter((r) => r.draft).length;
        return raised.length > 0
          ? `${raised.length} raised${drafts ? `, ${drafts} email draft${drafts === 1 ? "" : "s"} to approve` : ""}`
          : null;
      },
    },
    // After the mail and the reminders, so what they just found is handled in the same round.
    // Each is a job of its own, so one that fails never stops the others.
    ...(unifiedHarness
      ? aiJob("coordinator", async (ai) => {
          const coordinated = await coordinateChanged(db, ai, config, {
            mailbox: mailbox ? () => mailbox : null,
            services: defaultServices(process.env),
          });
          const failed = failures(coordinated);
          return coordinated.length > 0
            ? `${plural(coordinated.length, "book")} coordinated${failed ? `, ${failed} failed` : ""}`
            : null;
        })
      : [
          ...aiJob("client emails", async (ai) => {
            if (pilotHarness) {
              const mail = await pilotNewMail(db, ai, config, { mailbox: mailbox ? () => mailbox : null });
              const failed = failures(mail);
              return mail.length > 0 ? `${plural(mail.length, "email")} read (pilot)${failed ? `, ${failed} failed` : ""}` : null;
            }
            const mail = await handleNewMail(writing(ai));
            const failed = failures(mail);
            return mail.length > 0 ? `${plural(mail.length, "email")} read${failed ? `, ${failed} failed` : ""}` : null;
          }),
          ...aiJob("progress", async (ai) => {
            if (pilotHarness) {
              const moved = await pilotProgressChanged(db, ai, config);
              const failed = failures(moved);
              return moved.length > 0 ? `${plural(moved.length, "book")} moved along (pilot)${failed ? `, ${failed} failed` : ""}` : null;
            }
            const moved = await progressChanged(db, ai, config);
            const failed = failures(moved);
            return moved.length > 0 ? `${plural(moved.length, "book")} moved along${failed ? `, ${failed} failed` : ""}` : null;
          }),
          ...aiJob("assignment", async (ai) => {
            const placed = await assignChanged(db, ai, config);
            const failed = failures(placed);
            return placed.length > 0 ? `${placed.length} placed${failed ? `, ${failed} failed` : ""}` : null;
          }),
        ]),
    ...aiJob("reminder emails", async (ai) => {
      const nudges = await handleNewReminders(writing(ai));
      const failed = failures(nudges);
      return nudges.length > 0 ? `${plural(nudges.length, "reminder")} written${failed ? `, ${failed} failed` : ""}` : null;
    }),
    // After the calls are collected, so a call that just ended is read in the same round.
    ...aiJob("after-call", async (ai) => {
      const read = await afterCalls(db, ai, config);
      const notes = read.reduce((n, r) => n + (r.outcome.status === "done" ? r.outcome.notes : 0), 0);
      const failed = read.filter((r) => r.outcome.status === "failed").length;
      return read.length > 0
        ? `read ${read.length} call${read.length === 1 ? "" : "s"}, ${notes} note${notes === 1 ? "" : "s"} to approve${failed ? `, ${failed} failed` : ""}`
        : null;
    }),
    // Work June started on a call that its own process did not finish.
    ...(process.env.AGENTS_ENABLED === "true"
      ? [
          {
            name: "june",
            run: async () => {
              const services = defaultServices(process.env);
              const { expired, retried, ran } = await sweepJobs(db, services);
              // Attachments marked sent to clients are listed too, so a call can talk about both sides.
              const sentVersions = await registerSentVersions(db, { env: process.env });
              // New client files are read ahead, so a call has them at once.
              const files = await readNewFiles(db, services);
              // What clients asked June to email them, once their call is over.
              const followUps = await sendCallFollowUps(db, services);
              const notes = [
                followUps ? `${followUps} follow-up email${followUps === 1 ? "" : "s"} handled` : "",
                sentVersions ? `${sentVersions} sent version${sentVersions === 1 ? "" : "s"} listed` : "",
                files ? `${files} new file${files === 1 ? "" : "s"} read` : "",
                ran ? `${ran} background job${ran === 1 ? "" : "s"} run` : "",
                retried ? `${retried} restarted` : "",
                expired ? `${expired} given up` : "",
              ].filter(Boolean);
              return notes.length > 0 ? notes.join(", ") : null;
            },
          },
        ]
      : []),
    // Last, so a call queued this round is looked at in the next one, never rung on the spot.
    ...(process.env.AGENTS_ENABLED === "true"
      ? [
          {
            name: "calls",
            run: async () => {
              const dialer = elevenLabsDialer(db);
              const finished = await collectCalls(db, dialer);
              const placed = await placeDueCalls(db, dialer);
              const queued = !unifiedHarness && ai && (await aiReady()) ? await planCalls(db, ai, config) : [];
              const notes = [
                ...finished,
                ...placed,
                ...queued.flatMap(({ outcome }) => (outcome.status === "done" ? outcome.notes.filter((n) => n !== "no call") : [])),
              ];
              const failed = queued.filter(({ outcome }) => outcome.status === "failed").length;
              return notes.length > 0 || failed ? `${notes.join(", ")}${failed ? `${notes.length ? ", " : ""}${failed} failed` : ""}` : null;
            },
          },
        ]
      : []),
  ];
}

async function main() {
  const pool = createPool();
  const holder = await pool.connect();
  let stopping = false;
  try {
    const { rows } = await holder.query("select pg_try_advisory_lock($1) as got", [LOCK]);
    if (!rows[0].got) {
      log("Another worker is already running against this database, so this one stops.");
      return;
    }
    const db = createDb(pool);
    const work = jobs(db);
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.on(signal, () => {
        log(`${signal}: finishing this round, then stopping`);
        stopping = true;
      });
    }
    log(`Worker started. Jobs: ${work.map((j) => j.name).join(", ")}.${values.once ? " One round." : ""}`);
    do {
      await runJobs(work, log);
      writeFileSync(heartbeat, new Date().toISOString());
      if (values.once || stopping) break;
      await new Promise((resolve) => setTimeout(resolve, every));
    } while (!stopping);
    log("Worker stopped.");
  } finally {
    holder.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exit(1);
});
