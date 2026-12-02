// Checks the guarantees the database itself must enforce.
// Needs a migrated database in TEST_DATABASE_URL. Every test is rolled back.
import { existsSync } from "node:fs";

import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createPool } from "../src/db/client";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

let pool: Pool;
let db: PoolClient;
let projectId: string;

beforeAll(() => {
  if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set.");
  pool = createPool(process.env.TEST_DATABASE_URL);
});

afterAll(() => pool?.end());

beforeEach(async () => {
  db = await pool.connect();
  await db.query("begin");
  const client = await db.query("insert into clients (name) values ('Test') returning id");
  const project = await db.query(
    "insert into projects (client_id, book_title) values ($1, 'Test Book') returning id",
    [client.rows[0].id],
  );
  projectId = project.rows[0].id;
});

afterEach(async () => {
  await db.query("rollback");
  db.release();
});

const addEntry = () =>
  db.query(
    `insert into timeline_entries (project_id, occurred_at, recorded_by_type, kind, summary)
     values ($1, now(), 'system', 'note', 'Original') returning id, client_safe`,
    [projectId],
  );

describe("timeline entries", () => {
  it("are internal unless marked client-safe", async () => {
    const { rows } = await addEntry();
    expect(rows[0].client_safe).toBe(false);
  });

  it.each([
    ["updated", "update timeline_entries set summary = 'Changed'"],
    ["deleted", "delete from timeline_entries"],
    ["truncated", "truncate timeline_entries"],
  ])("cannot be %s", async (_, statement) => {
    await addEntry();
    await expect(db.query(statement)).rejects.toThrow(/append-only/);
  });

  it("must name the staff member when recorded by staff", async () => {
    await expect(
      db.query(
        `insert into timeline_entries (project_id, occurred_at, recorded_by_type, kind, summary)
         values ($1, now(), 'staff', 'note', 'No author')`,
        [projectId],
      ),
    ).rejects.toThrow(/timeline_entries_staff_recorder/);
  });
});

describe("deliverables", () => {
  it("must say who has the next move", async () => {
    await expect(
      db.query("insert into deliverables (project_id, type) values ($1, 'cover')", [projectId]),
    ).rejects.toThrow(/waiting_on/);
  });
});
