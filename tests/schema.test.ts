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

describe("tasks", () => {
  const addTask = async (columns = "", values = "") => {
    const staff = await db.query(
      "insert into staff_users (name, email, role) values ('T', 'schema-test@example.com', 'ceo') returning id",
    );
    return db.query(
      `insert into tasks (project_id, assignee_id, title, priority, estimated_hours${columns})
       values ($1, $2, 'Card', 'medium', 1${values})`,
      [projectId, staff.rows[0].id],
    );
  };

  it.each([
    [", client_next_step", ", 'Reply to us'"],
    [", waiting_since", ", current_date"],
  ])("keep what the client is told off internal cards (%s)", async (column, value) => {
    await expect(addTask(column, value)).rejects.toThrow(/tasks_client_fields_on_client_work_only/);
  });

  it("refuses a parent task on client work", async () => {
    const parent = await addTask();
    // Wait until a client task has no related_task_id; addTask inserts one internal task.
    const parentId = (
      await db.query("select id from tasks where project_id = $1 limit 1", [projectId])
    ).rows[0].id;
    expect(parent).toBeDefined();
    await expect(
      db.query(
        `insert into tasks (project_id, assignee_id, title, priority, estimated_hours, client_type, related_task_id)
         values ($1, (select assignee_id from tasks where id = $2), 'Cover', 'medium', 1, 'cover', $2)`,
        [projectId, parentId],
      ),
    ).rejects.toThrow(/tasks_client_work_shape/);
  });

  it("keeps sent-to-client markers whole on attachments", async () => {
    const staff = await db.query(
      "insert into staff_users (name, email, role) values ('A', 'att-schema@example.com', 'ceo') returning id",
    );
    const task = await db.query(
      `insert into tasks (project_id, assignee_id, title, priority, estimated_hours, client_type)
       values ($1, $2, 'Cover', 'medium', 1, 'cover') returning id`,
      [projectId, staff.rows[0].id],
    );
    await expect(
      db.query(
        `insert into attachments (task_id, uploaded_by_id, name, content_type, size_bytes, storage_name, sent_to_client_at)
         values ($1, $2, 'cover.png', 'image/png', 10, 's1', now())`,
        [task.rows[0].id, staff.rows[0].id],
      ),
    ).rejects.toThrow(/attachments_sent_is_whole/);
  });
});
