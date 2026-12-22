// A lead and a client are one record: who may see it, and what closing it does.
import { desc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import { leadEvents } from "../src/db/schema";
import {
  closeLead,
  createLead,
  getLead,
  listLeadOwners,
  listLeads,
  reopenLead,
  updateLead,
} from "../src/server/leads";
import { createProject } from "../src/server/projects";
import { addStaff, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

/** A lead's history, newest first. */
const history = async (db: Parameters<Parameters<typeof rolledBack>[0]>[0], clientId: string) =>
  (await db.select().from(leadEvents).where(eq(leadEvents.clientId, clientId)).orderBy(desc(leadEvents.sequence))).map(
    (e) => e.summary,
  );

async function sales(db: Db) {
  const admin = await addStaff(db, "admin");
  const manager = await addStaff(db, "am");
  const head = await addStaff(db, "front_sale_head");
  const seller = await addStaff(db, "front_seller", { name: "Sol Seller", reportsToId: head.id });
  const other = await addStaff(db, "front_seller", { reportsToId: head.id });
  return { admin, manager, head, seller, other };
}

const names = async (db: Db, actor: Parameters<typeof listLeads>[1]) =>
  (await listLeads(db, actor)).map((lead) => lead.name);

describe("leads", () => {
  it("are each seen by the people they concern", () =>
    rolledBack(async (db) => {
      const { admin, manager, head, seller, other } = await sales(db);
      const mine = await createLead(db, seller, { name: "A Mine" });
      await createLead(db, other, { name: "B Theirs" });
      await createLead(db, admin, { name: "C Unowned", ownerId: null });
      await createLead(db, admin, { name: "D Returning", paid: true });

      expect(mine).toMatchObject({ status: "open", ownerId: seller.id });
      expect(await names(db, admin)).toEqual(["A Mine", "B Theirs", "C Unowned", "D Returning"]);
      expect(await names(db, manager)).toEqual([]);
      // Open ones (and claimable pool), but not a client front sales never had.
      expect(await names(db, head)).toEqual(["A Mine", "B Theirs", "C Unowned"]);
      expect(await names(db, seller)).toEqual(["A Mine", "C Unowned"]);
      await expect(getLead(db, other, mine.id)).rejects.toMatchObject({ status: 404 });
      await expect(updateLead(db, other, mine.id, { name: "X" })).rejects.toMatchObject({
        status: 404,
      });
      await expect(closeLead(db, other, mine.id)).rejects.toMatchObject({ status: 404 });
      const employee = await addStaff(db, "employee");
      await expect(listLeads(db, employee)).rejects.toMatchObject({ status: 403 });
    }));

  it("become clients when closed, on the same record", () =>
    rolledBack(async (db) => {
      const { admin, manager, head, seller } = await sales(db);
      const lead = await createLead(db, seller, { name: "Pending", email: "p@example.com" });
      const project = () => createProject(db, manager, { clientId: lead.id, bookTitle: "Early" });
      await expect(project()).rejects.toThrow("closed (paid)");

      const closed = await closeLead(db, seller, lead.id);
      expect(closed).toMatchObject({ id: lead.id, status: "closed", closedByName: "Sol Seller" });
      expect(await project()).toMatchObject({ clientId: lead.id });
      expect(await names(db, head)).toEqual(["Pending"]);
      await expect(updateLead(db, seller, lead.id, { name: "X" })).rejects.toMatchObject({
        status: 403,
      });
      await expect(closeLead(db, manager, lead.id)).rejects.toMatchObject({ status: 409 });
      await expect(reopenLead(db, manager, lead.id)).rejects.toMatchObject({ status: 403 });
      expect(await reopenLead(db, admin, lead.id)).toMatchObject({
        status: "open",
        closedAt: null,
      });
      expect(await history(db, lead.id)).toEqual([
        "Reopened",
        "Marked closed (paid)",
        "Lead added",
      ]);
    }));

  it("are given out only by those who may, and never added twice", () =>
    rolledBack(async (db) => {
      const { manager, head, seller, other } = await sales(db);
      await expect(createLead(db, seller, { name: "X", ownerId: other.id })).rejects.toMatchObject({
        status: 403,
      });
      await expect(createLead(db, seller, { name: "X", paid: true })).rejects.toMatchObject({
        status: 403,
      });
      await expect(createLead(db, head, { name: "X", ownerId: manager.id })).rejects.toMatchObject({
        status: 400,
      });
      const lead = await createLead(db, head, { name: "Y", email: "y@example.com" });
      await updateLead(db, head, lead.id, { ownerId: seller.id, notes: "Likes mornings" });
      expect(await history(db, lead.id)).toEqual([
        "Given to Sol Seller",
        "Changed notes",
        "Lead added",
      ]);
      await expect(createLead(db, manager, { name: "Z", email: "Y@Example.com" })).rejects.toMatchObject(
        { status: 409 },
      );
      expect(await listLeadOwners(db, seller)).toEqual([]);
    }));

  it("keep a history that cannot be rewritten", () =>
    rolledBack(async (db) => {
      const { manager } = await sales(db);
      await createLead(db, manager, { name: "Kept" });
      await expect(db.execute("delete from lead_events")).rejects.toThrow();
    }));
});
