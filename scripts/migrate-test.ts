// Applies migrations to the test database.
import { existsSync } from "node:fs";

import { migrate } from "drizzle-orm/node-postgres/migrator";

import { createDb, createPool } from "../src/db/client";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

async function main() {
  if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set.");
  const pool = createPool(process.env.TEST_DATABASE_URL);
  try {
    await migrate(createDb(pool), { migrationsFolder: "drizzle" });
    console.log("Test database is up to date.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
