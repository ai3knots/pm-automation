// Applies migrations to the test database, and saves the built-in roles in it. Every test needs
// them, and tests that each insert the same rows wait for one another.
import { existsSync } from "node:fs";

import { migrate } from "drizzle-orm/node-postgres/migrator";

import { createDb, createPool } from "../src/db/client";
import { ensureRolesSeeded } from "../src/server/rbac-seed";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

async function main() {
  if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set.");
  const pool = createPool(process.env.TEST_DATABASE_URL);
  try {
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "drizzle" });
    await ensureRolesSeeded(db);
    console.log("Test database is up to date.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
