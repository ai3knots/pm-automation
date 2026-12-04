// Creates a staff account, or resets the password and access of an existing one.
// Used to create the first admin, and to recover if someone is locked out.
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

import { createDb, createPool } from "../src/db/client";
import { needsDepartment, ROLE_LABELS, STAFF_ROLES } from "../src/lib/roles";
import { findStaffByEmail, insertStaff, saveStaff } from "../src/server/staff";
import { parse, staffCreate } from "../src/server/validation";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});

/** Accepts a role as it is stored or as it is shown, in any case. */
function roleKey(answer: string) {
  const wanted = answer.trim().toLowerCase();
  return STAFF_ROLES.find((r) => r === wanted || ROLE_LABELS[r].toLowerCase() === wanted) ?? wanted;
}

async function readAnswers() {
  // Environment variables allow the script to run without a keyboard.
  const { STAFF_EMAIL, STAFF_NAME, STAFF_ROLE, STAFF_DEPARTMENT, STAFF_PASSWORD } = process.env;
  if (STAFF_EMAIL && STAFF_NAME && STAFF_ROLE && STAFF_PASSWORD) {
    return {
      email: STAFF_EMAIL,
      name: STAFF_NAME,
      role: roleKey(STAFF_ROLE),
      department: STAFF_DEPARTMENT || undefined,
      password: STAFF_PASSWORD,
    };
  }
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  try {
    const email = await rl.question("Email: ");
    const name = await rl.question("Full name: ");
    console.log(`Roles: ${STAFF_ROLES.map((r) => ROLE_LABELS[r]).join(", ")}`);
    const role = roleKey((await rl.question("Role [CEO]: ")) || "ceo");
    const department = needsDepartment(role as (typeof STAFF_ROLES)[number])
      ? await rl.question("Department (writing, editing, cover_design, websites, publishing, marketing, animation): ")
      : undefined;
    process.stdout.write("Password (12+ characters, not shown): ");
    hidden = true;
    const password = await rl.question("");
    hidden = false;
    process.stdout.write("\n");
    return { email, name, role, department, password };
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
      console.log(`Created ${ROLE_LABELS[input.role]} account for ${input.email}.`);
      return;
    }
    await saveStaff(db, existing.id, {
      name: input.name,
      role: input.role,
      department: input.department,
      isActive: true,
      password: input.password,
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
