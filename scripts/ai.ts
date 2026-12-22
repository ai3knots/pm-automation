// The AI helper from the command line.
//
//   npm run ai -- coordinate --book "Title" [--force] run the project agent of the client who owns this book
//   npm run ai -- cards --book "Title" [--read]      fill the book's open cards from its briefs now (--read also has the AI write what matters most)
//   npm run ai -- runs [--limit 15]                   recent AI harness runs and cache hit ratios
//   npm run ai -- cost [--days 7]                     tokens (and dollars, if AI_PRICES is set) used
//   npm run ai -- digest [--day 2026-12-09]            what the AI did on a day
//   npm run ai -- explain                             draft plain explanations of brief questions (an admin approves them)
//   npm run ai -- eval                                hostile cases and history questions against the real model, on made-up data (costs a little)
//
// Needs GEMINI_API_KEY. The worker does the same by itself when AI_ENABLED=true.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { createDb, createPool } from "../src/db/client";
import { tasks } from "../src/db/schema";
import { BRIEF_TYPES } from "../src/lib/intake";
import { syncCardBriefs } from "../src/server/card-brief";
import { readCardBriefs } from "../src/server/ai/card-briefs";
import { draftHelp } from "../src/server/agent/help";
import { defaultServices } from "../src/server/agent/services";
import { buildDigest, formatDigest } from "../src/server/ai/digest";
import { listHarnessRuns, runClientAgent } from "../src/server/ai/harness";
import { aiConfig, geminiProvider } from "../src/server/ai/provider";
import { formatUsage, summariseUsage } from "../src/server/ai/usage";
import { listProjects } from "../src/server/projects";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    book: { type: "string" },
    force: { type: "boolean" },
    read: { type: "boolean" },
    days: { type: "string" },
    day: { type: "string" },
    limit: { type: "string" },
  },
});

/** Runs the hostile cases and the history questions against the real model. */
function evaluate() {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set in .env.local");
  if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set in .env.local");
  const run = spawnSync("npx", ["vitest", "run", "tests/ai-eval.test.ts", "tests/ai-memory-live.test.ts"], {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, AI_EVAL_LIVE: "true" },
  });
  process.exit(run.status ?? 1);
}

async function main() {
  if (positionals[0] === "eval") return evaluate();
  const pool = createPool();
  const db = createDb(pool);
  try {
    if (positionals[0] === "digest") {
      if (values.day && !/^\d{4}-\d{2}-\d{2}$/.test(values.day)) throw new Error("--day must look like 2026-12-09");
      console.log(formatDigest(await buildDigest(db, { day: values.day })));
      return;
    }
    if (positionals[0] === "explain") {
      const config = aiConfig();
      console.log(`Drafting explanations with ${config.analysisModel}...`);
      const { made, skipped } = await draftHelp(db, geminiProvider(), config);
      console.log(`${made} draft${made === 1 ? "" : "s"} written${skipped ? `, ${skipped} left out for their wording` : ""}. An admin approves them in the Agent inbox; none is used on a call before that.`);
      return;
    }
    if (positionals[0] === "cost") {
      const days = Number(values.days ?? 7);
      if (!Number.isFinite(days) || days <= 0) throw new Error("--days must be a number above 0");
      console.log(`AI use in the last ${days} day${days === 1 ? "" : "s"}:\n`);
      console.log(formatUsage(await summariseUsage(db, new Date(Date.now() - days * 86_400_000))));
      return;
    }
    if (positionals[0] === "runs") {
      const limit = Number(values.limit ?? 15);
      const runs = await listHarnessRuns(db, { limit: Number.isFinite(limit) && limit > 0 ? limit : 15 });
      if (runs.length === 0) {
        console.log("No AI harness runs recorded yet.");
        return;
      }
      for (const r of runs) {
        const dur = r.durationMs !== null ? `${(r.durationMs / 1000).toFixed(1)}s` : "running";
        console.log(
          `${r.startedAt.slice(0, 19)}  ${r.agent.padEnd(20)} ${r.status.padEnd(18)} ${r.stepsUsed}/${r.maxSteps} steps  ${r.inputTokens} in (${r.cacheHitPct}% cached) ${r.outputTokens} out  ${dur}  ${r.bookTitle ?? "-"}`,
        );
      }
      return;
    }
    if (!values.book) throw new Error('Say which book: --book "Title"');
    const project = (await listProjects(db)).find((p) => p.bookTitle === values.book);
    if (!project) throw new Error(`No project called "${values.book}"`);
    const command = positionals[0];

    if (command === "cards") {
      const open = await db.select().from(tasks).where(and(eq(tasks.projectId, project.id), isNull(tasks.archivedAt), isNotNull(tasks.clientType)));
      let filled = 0;
      for (const type of BRIEF_TYPES) filled += await syncCardBriefs(db, project.id, type);
      console.log(`${filled} of ${open.length} client cards given what the client said in their brief.`);
      if (values.read) {
        const config = aiConfig();
        const read = await readCardBriefs(db, geminiProvider(), config, { limit: 12 });
        console.log(`The AI read ${read.length} card${read.length === 1 ? "" : "s"}: ${read.map((r) => r.status).join(", ") || "nothing to read"}.`);
      }
    } else if (command === "coordinate") {
      const config = aiConfig();
      console.log(`Running the project agent for the client of "${project.bookTitle}" with ${config.analysisModel}...`);
      const outcome = await runClientAgent(db, geminiProvider(), config, project.clientId, {
        force: values.force,
        services: defaultServices(process.env),
      });
      if (outcome.status === "done") {
        const r = outcome.result;
        console.log(
          `Done (${r.status}): ${r.stepsUsed} steps, ${r.inputTokens} in (${r.cachedInputTokens} cached), ${r.outputTokens} out.\n${r.text}`,
        );
      } else if (outcome.status === "failed") {
        console.log(`Failed: ${outcome.error}`);
      } else {
        console.log(`Skipped: ${outcome.reason.replaceAll("_", " ")}. Use --force to run anyway.`);
      }
    } else {
      throw new Error('Commands: cards, coordinate, runs, digest, explain, cost, eval. Example: npm run ai -- cards --book "Title"');
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exit(1);
});
