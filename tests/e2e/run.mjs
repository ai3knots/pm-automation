// Rebuilds a throwaway database, builds and starts the app, runs the browser
// walk-through and then photographs and checks every screen.
//
// Needs E2E_DATABASE_URL, pointing at a database whose name contains "e2e".
// EVERYTHING IN THAT DATABASE IS DELETED on each run.
//
// Options: --skip-build (reuse the last build), --strict (fail on screen problems).
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const root = fileURLToPath(new URL("../..", import.meta.url));
process.chdir(root);
if (!process.env.E2E_DATABASE_URL && existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("Set E2E_DATABASE_URL to a throwaway database.");
if (!new URL(url).pathname.includes("e2e")) {
  throw new Error('Refusing to run: the database name must contain "e2e", because it is wiped.');
}

const skipBuild = process.argv.includes("--skip-build");
const strict = process.argv.includes("--strict");
const port = process.env.E2E_PORT ?? "3517";
const base = `http://127.0.0.1:${port}`;
const output = "tests/e2e/output";
const channel = process.env.E2E_BROWSER_CHANNEL ?? "msedge";
mkdirSync(output, { recursive: true });

const env = {
  ...process.env,
  DATABASE_URL: url,
  BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
  BETTER_AUTH_URL: base,
  // Matches the browser, so "today" means the same day in both.
  BUSINESS_TIME_ZONE: Intl.DateTimeFormat().resolvedOptions().timeZone,
  // So the walk-through can play the voice platform.
  AGENTS_ENABLED: "true",
  AGENT_PLATFORM_SECRET: randomBytes(32).toString("base64url"),
  // Files made by the walk-through stay out of the folder holding real ones.
  ATTACHMENTS_DIR: "tests/e2e/output/attachments",
};
const admin = {
  STAFF_EMAIL: "admin@example.com",
  STAFF_NAME: "Test Admin",
  STAFF_ROLE: "ceo",
  STAFF_PASSWORD: "temporary-admin-pass",
};

const next = "node_modules/next/dist/bin/next";
const tsx = "node_modules/tsx/dist/cli.mjs";

function node(args, extra = {}) {
  const result = spawnSync(process.execPath, args, { stdio: "inherit", env: { ...env, ...extra } });
  return result.status ?? 1;
}
function must(args, extra) {
  if (node(args, extra) !== 0) throw new Error(`Failed: ${args.join(" ")}`);
}

async function resetDatabase() {
  const pool = new pg.Pool({ connectionString: url });
  try {
    await pool.query("drop schema if exists public cascade");
    await pool.query("drop schema if exists drizzle cascade");
    await pool.query("create schema public");
    await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  } finally {
    await pool.end();
  }
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await fetch(`${base}/login`).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The app did not start");
}

await resetDatabase();
must([tsx, "src/db/seed.ts"]);
if (!skipBuild) must([next, "build"]);
must([tsx, "scripts/create-staff.ts"], admin);

const server = spawn(process.execPath, [next, "start", "-p", port, "-H", "127.0.0.1"], {
  env,
  stdio: ["ignore", "ignore", "inherit"],
});
let failed = 0;
try {
  await waitForServer();
  failed += node(["tests/e2e/walkthrough.mjs", base, output, channel]);
  failed += node(["tests/e2e/screens.mjs", base, output, channel, ...(strict ? ["--strict"] : [])]);
} finally {
  server.kill();
}
process.exitCode = failed ? 1 : 0;
