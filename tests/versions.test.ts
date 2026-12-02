// Step 3.1: deliverable version history.
import { describe, expect, it } from "vitest";

import {
  createDeliverable,
  setDeliverableArchived,
  updateDeliverable,
} from "../src/server/deliverables";
import { getProjectStatus } from "../src/server/status";
import { listTimeline } from "../src/server/timeline";
import { createVersion, listVersions, updateVersion } from "../src/server/versions";
import type { Db } from "../src/db/client";
import { addProject, setupTestDb } from "./helpers";

const rolledBack = setupTestDb();

async function addCover(db: Db, values: object = {}) {
  const { pm, project } = await addProject(db);
  const cover = await createDeliverable(db, pm, project.id, {
    type: "cover",
    waitingOn: "team",
    ...values,
  });
  return { pm, project, cover };
}

const history = async (db: Db, projectId: string) =>
  JSON.stringify(await listTimeline(db, projectId));

describe("version history", () => {
  it("starts with one version, at the number given", () =>
    rolledBack(async (db) => {
      const { pm, cover } = await addCover(db, { version: 3 });
      expect(await listVersions(db, cover.id)).toMatchObject([
        { number: 3, current: true, createdByName: pm.name },
      ]);
    }));

  it("starts the next version fresh, keeping the earlier one and the old values", () =>
    rolledBack(async (db) => {
      const { pm, project, cover } = await addCover(db, {
        status: "changes_requested",
        waitingOn: "client",
        dueDate: "2026-11-20",
        clientNextStep: "Old step",
      });
      const next = await createVersion(db, pm, cover.id, { note: "Bigger title" });
      expect(next).toMatchObject({
        version: 2,
        status: "in_progress",
        waitingOn: "team",
        dueDate: null,
        clientNextStep: null,
      });
      expect((await listVersions(db, cover.id)).map((v) => [v.number, v.current])).toEqual([
        [2, true],
        [1, false],
      ]);
      const timeline = await history(db, project.id);
      expect(timeline).toContain("Cover v2 started");
      expect(timeline).toContain("Due date changed from 20 Nov 2026 to none");
    }));

  it("cannot have its number edited by hand", () =>
    rolledBack(async (db) => {
      const { pm, cover } = await addCover(db);
      await expect(updateDeliverable(db, pm, cover.id, { version: 5 })).rejects.toThrow(
        /Unrecognized key/,
      );
    }));

  it("accepts web addresses only, and keeps them off the timeline", () =>
    rolledBack(async (db) => {
      const { pm, project, cover } = await addCover(db);
      const [version] = await listVersions(db, cover.id);
      const save = (fileUrl: string) => updateVersion(db, pm, version.id, { fileUrl });
      await expect(save("javascript:alert(1)")).rejects.toThrow(/web address/);
      await save("https://files.example.com/SHARE-TOKEN");
      const timeline = await history(db, project.id);
      expect(timeline).toContain("Cover v1: file link updated");
      expect(timeline).not.toContain("SHARE-TOKEN");
    }));

  it("keeps notes and links out of project status", () =>
    rolledBack(async (db) => {
      const { pm, project, cover } = await addCover(db);
      await createVersion(db, pm, cover.id, {
        note: "PRIVATE-NOTE",
        fileUrl: "https://example.com/PRIVATE-LINK",
        internalNextStep: "PRIVATE-STEP",
      });
      const status = JSON.stringify(await getProjectStatus(db, project.id));
      expect(status).toContain('"version":2');
      expect(status).not.toContain("PRIVATE");
    }));

  it("cannot be added to an archived deliverable", () =>
    rolledBack(async (db) => {
      const { pm, cover } = await addCover(db);
      await setDeliverableArchived(db, pm, cover.id, { archived: true });
      await expect(createVersion(db, pm, cover.id, {})).rejects.toThrow(/Restore/);
    }));
});
