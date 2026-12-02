// Creates a staff account, or resets the password and access of an existing one.
// Used to create the first admin, and to recover if someone is locked out.
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

import { eq } from "drizzle-orm";

import { createDb, createPool } from "../src/db/client";
import { staffUsers } from "../src/db/schema";
import { findStaffByEmail, insertStaff, setPassword } from "../src/server/staff";
import { parse, staffCreate } from "../src/server/validation";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});

async function readAnswers() {
  // Environment variables allow the script to run without a keyboard.
  const { STAFF_EMAIL, STAFF_NAME, STAFF_ROLE, STAFF_PASSWORD } = process.env;
  if (STAFF_EMAIL && STAFF_NAME && STAFF_ROLE && STAFF_PASSWORD) {
    return { email: STAFF_EMAIL, name: STAFF_NAME, role: STAFF_ROLE, password: STAFF_PASSWORD };
  }
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  try {
    const email = await rl.question("Email: ");
    const name = await rl.question("Full name: ");
    const role = (await rl.question("Role (admin, pm, am) [admin]: ")) || "admin";
    process.stdout.write("Password (12+ characters, not shown): ");
    hidden = true;
    const password = await rl.question("");
    hidden = false;
    process.stdout.write("\n");
    return { email, name, role, password };
  } finally {
    rl.close();
  }
}

async function main() {
  const input = parse(staffCreate, await readAnswers());
  const pool = createPool();
  try {
    const db = createDb(pool);
    const existing = await findStaffByEmail(db, input.email);
    if (!existing) {
      await insertStaff(db, input);
      console.log(`Created ${input.role} account for ${input.email}.`);
      return;
    }
    await db.transaction(async (tx) => {
      await tx
        .update(staffUsers)
        .set({ name: input.name, role: input.role, isActive: true })
        .where(eq(staffUsers.id, existing.id));
      await setPassword(tx, existing.id, input.password);
    });
    console.log(`Updated the existing account for ${input.email}.`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
