// Shared set-up for tests that use the database in TEST_DATABASE_URL.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";

import { TransactionRollbackError } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll } from "vitest";

import { createDb, createPool, type Db } from "../src/db/client";
import type { StaffRole } from "../src/lib/domain";
import { createClient } from "../src/server/clients";
import { createProject } from "../src/server/projects";
import { insertStaff } from "../src/server/staff";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

export const password = "a-long-test-password";

/** Call at the top of a test file. Returns a runner that rolls every test back. */
export function setupTestDb() {
  let pool: Pool;
  beforeAll(() => {
    if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set.");
    pool = createPool(process.env.TEST_DATABASE_URL);
  });
  afterAll(() => pool?.end());

  return async function rolledBack(test: (db: Db) => Promise<void>) {
    try {
      await createDb(pool).transaction(async (tx) => {
        await test(tx);
        tx.rollback();
      });
    } catch (error) {
      if (!(error instanceof TransactionRollbackError)) throw error;
    }
  };
}

export const addStaff = (db: Db, role: StaffRole) =>
  insertStaff(db, { name: `Test ${role}`, email: `${randomUUID()}@example.com`, role, password });

export async function addProject(db: Db, bookTitle = "Test Book") {
  const pm = await addStaff(db, "pm");
  const client = await createClient(db, { name: "Test Client" });
  const project = await createProject(db, pm, { clientId: client.id, bookTitle });
  return { pm, client, project };
}
