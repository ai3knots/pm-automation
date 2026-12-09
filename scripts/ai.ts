// The AI helper from the command line. It only ever adds suggestions to the Agent inbox.
//
//   npm run ai -- show --book "Title"                 what the AI would be shown, sent nowhere
//   npm run ai -- analyse --book "Title"              read one book now (uses the AI, costs a little)
//   npm run ai -- analyse --book "Title" --force      read it again even if nothing changed
//
// Needs GEMINI_API_KEY. The worker does the same by itself when AI_ENABLED=true.
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import { createDb, createPool } from "../src/db/client";
import { analyseProject } from "../src/server/ai/analyse";
import { buildAnalysisInput } from "../src/server/ai/analysis-input";
import { aiConfig, geminiProvider } from "../src/server/ai/provider";
import { listProjects } from "../src/server/projects";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { book: { type: "string" }, force: { type: "boolean" } },
});

async function main() {
  const pool = createPool();
  const db = createDb(pool);
  try {
    if (!values.book) throw new Error('Say which book: --book "Title"');
    const project = (await listProjects(db)).find((p) => p.bookTitle === values.book);
    if (!project) throw new Error(`No project called "${values.book}"`);
    const command = positionals[0];

    if (command === "show") {
      const { input, withheld } = await buildAnalysisInput(db, project.id);
      console.log(JSON.stringify(input, null, 2));
      console.log(withheld.length ? `\nHeld back: ${withheld.map((w) => w.where).join("; ")}` : "\nNothing was held back.");
    } else if (command === "analyse") {
      const config = aiConfig();
      console.log(`Reading "${project.bookTitle}" with ${config.analysisModel}...`);
      const outcome = await analyseProject(db, geminiProvider(), config, project.id, { force: values.force });
      if (outcome.status === "done") {
        console.log(`${outcome.suggestions} new suggestion${outcome.suggestions === 1 ? "" : "s"} in the Agent inbox.\n${outcome.summary}`);
      } else if (outcome.status === "failed") {
        console.log(`It failed: ${outcome.error}`);
      } else {
        console.log(`Skipped: ${outcome.reason.replaceAll("_", " ")}. Use --force to read it again.`);
      }
    } else {
      throw new Error('Commands: show, analyse. Example: npm run ai -- show --book "Title"');
    }
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exit(1);
});
