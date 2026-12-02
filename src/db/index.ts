import "server-only";

import type { Pool } from "pg";

import { createDb, createPool } from "./client";

// Reuse one pool across hot reloads in development.
const globalForDb = globalThis as unknown as { pool?: Pool };

let db: ReturnType<typeof createDb> | undefined;

// Lazy, so that building the app does not require a database.
export function getDb() {
  if (!db) {
    const pool = globalForDb.pool ?? createPool();
    if (process.env.NODE_ENV !== "production") globalForDb.pool = pool;
    db = createDb(pool);
  }
  return db;
}
