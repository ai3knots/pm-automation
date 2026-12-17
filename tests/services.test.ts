// Business rules and sign-in, against a migrated database in TEST_DATABASE_URL.
// Every test runs in a transaction that is rolled back.
import { randomBytes, randomUUID } from "node:crypto";

import { desc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { createAuth } from "../src/auth/create-auth";
import type { Db } from "../src/db/client";
import { timelineEntries } from "../src/db/schema";
import { createLead, updateLead } from "../src/server/leads";
import { updateProject } from "../src/server/projects";
import { createStaff, updateStaff } from "../src/server/staff";
import { addProject, addStaff, password, setupTestDb } from "./helpers";

process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
process.env.BETTER_AUTH_URL = "http://localhost:3000";

const rolledBack = setupTestDb();

const entries = (db: Db, projectId: string) =>
  db
    .select()
    .from(timelineEntries)
    .where(eq(timelineEntries.projectId, projectId))
    .orderBy(desc(timelineEntries.summary));

describe("clients", () => {
  it("keeps fields that an update leaves out", () =>
    rolledBack(async (db) => {
      const actor = await addStaff(db, "am");
      const client = await createLead(db, actor, { name: "A", email: "a@example.com", phone: "123" });
      const updated = await updateLead(db, actor, client.id, { phone: "" });
      expect(updated).toMatchObject({ name: "A", email: "a@example.com", phone: null });
    }));
});

describe("projects", () => {
  it("records creation on the timeline", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      expect(await entries(db, project.id)).toMatchObject([
        { kind: "record_change", summary: "Project created", recordedByStaffId: pm.id },
      ]);
    }));

  it("records old and new values as an internal entry", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await updateProject(db, pm, project.id, { stage: "production", pmId: pm.id });
      const [change] = (await entries(db, project.id)).filter((e) => e.changes);
      expect(change.clientSafe).toBe(false);
      expect(change.summary).toBe(
        "PM changed from none to Test pm; Stage changed from Onboarding to Production",
      );
      expect(change.changes).toContainEqual({
        entity: "project",
        entityId: project.id,
        field: "stage",
        from: "onboarding",
        to: "production",
      });
    }));

  it("records nothing when nothing changes", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      await updateProject(db, pm, project.id, { bookTitle: "Test Book", stage: "onboarding" });
      expect(await entries(db, project.id)).toHaveLength(1);
    }));

  it("rejects assigning an account manager as PM", () =>
    rolledBack(async (db) => {
      const { pm, project } = await addProject(db);
      const am = await addStaff(db, "am");
      await expect(updateProject(db, pm, project.id, { pmId: am.id })).rejects.toThrow(
        /cannot be assigned/,
      );
    }));
});

describe("staff and sign-in", () => {
  const signIn = (db: Db, email: string, pass = password) =>
    createAuth(db).api.signInEmail({ body: { email, password: pass }, asResponse: true });

  it("signs in with the right password only", () =>
    rolledBack(async (db) => {
      const staff = await addStaff(db, "pm");
      expect((await signIn(db, staff.email)).status).toBe(200);
      expect((await signIn(db, staff.email, "wrong-password-here")).status).toBe(401);
    }));

  it("blocks a deactivated account", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      const staff = await addStaff(db, "pm");
      await updateStaff(db, admin, staff.id, { isActive: false });
      const response = await signIn(db, staff.email);
      expect(response.ok).toBe(false);
      expect(response.headers.get("set-cookie") ?? "").not.toMatch(/session_token=[^;]/);
    }));

  it("lets someone change their own password, signing out other devices", () =>
    rolledBack(async (db) => {
      const staff = await addStaff(db, "pm");
      const auth = createAuth(db);
      const cookieFrom = (r: Response) => r.headers.get("set-cookie")!.split(";")[0];
      const here = cookieFrom(await signIn(db, staff.email));
      const elsewhere = cookieFrom(await signIn(db, staff.email));
      const change = (currentPassword: string) =>
        auth.api.changePassword({
          body: { currentPassword, newPassword: "a-brand-new-password", revokeOtherSessions: true },
          headers: new Headers({ cookie: here }),
          asResponse: true,
        });
      expect((await change("not-my-password")).ok).toBe(false);
      expect((await change(password)).ok).toBe(true);
      expect(await auth.api.getSession({ headers: new Headers({ cookie: elsewhere }) })).toBeNull();
      expect((await signIn(db, staff.email)).status).toBe(401);
      expect((await signIn(db, staff.email, "a-brand-new-password")).status).toBe(200);
    }));

  it("does not allow public sign-up", () =>
    rolledBack(async (db) => {
      const response = await createAuth(db).api.signUpEmail({
        body: { name: "X", email: `${randomUUID()}@example.com`, password } as never,
        asResponse: true,
      });
      expect(response.ok).toBe(false);
    }));

  it("does not let someone change their own role", () =>
    rolledBack(async (db) => {
      const staff = await addStaff(db, "pm");
      const auth = createAuth(db);
      const cookie = (await signIn(db, staff.email)).headers.get("set-cookie")!.split(";")[0];
      const response = await auth.api.updateUser({
        body: { role: "ceo" } as never,
        headers: new Headers({ cookie }),
        asResponse: true,
      });
      expect(response.ok).toBe(false);
      const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
      expect(session?.user.role).toBe("project_manager_sales");
    }));

  it("lets only an admin manage staff", () =>
    rolledBack(async (db) => {
      const pm = await addStaff(db, "pm");
      await expect(createStaff(db, pm, {})).rejects.toThrow(/Only an admin|permission/i);
    }));

  it("stops an admin removing their own access", () =>
    rolledBack(async (db) => {
      const admin = await addStaff(db, "admin");
      await expect(updateStaff(db, admin, admin.id, { isActive: false })).rejects.toThrow(
        /your own admin access/,
      );
    }));
});
