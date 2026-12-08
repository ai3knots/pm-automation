// Loads the three made-up sample projects from docs/step-1-record.md.
// Safe to run again: rows that already exist are left as they are.
import { existsSync } from "node:fs";

import { COVER_CHECKS, type CoverChecks } from "../lib/domain";
import { createDb, createPool } from "./client";
import {
  clients,
  deliverableVersions,
  projects,
  staffUsers,
  tasks,
  timelineEntries,
  versionEvents,
} from "./schema";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const uid = (group: number, n: number) =>
  `00000000-0000-4000-8000-${String(group * 1000 + n).padStart(12, "0")}`;

const pm = uid(1, 1);
const am = uid(1, 2);

const samples = [
  { n: 1, client: "Sample Client A", title: "The Salt Road", revisionPolicy: "unlimited" as const },
  { n: 2, client: "Sample Client B", title: "Quiet Orchard", revisionPolicy: "unlimited" as const },
  // Left unconfirmed, to show how a missing answer looks.
  { n: 3, client: "Sample Client C", title: "Northbound", revisionPolicy: null },
];

async function main() {
  const pool = createPool();
  try {
    await createDb(pool).transaction(async (tx) => {
      await tx
        .insert(staffUsers)
        .values([
          { id: pm, name: "Sample PM", email: "pm@example.com", role: "project_manager_sales" },
          { id: am, name: "Sample AM", email: "am@example.com", role: "upseller" },
        ])
        .onConflictDoNothing();

      await tx
        .insert(clients)
        .values(
          samples.map((s) => ({
            id: uid(2, s.n),
            name: s.client,
            email: `client${s.n}@example.com`,
            status: "closed" as const,
          })),
        )
        .onConflictDoNothing();

      await tx
        .insert(projects)
        .values(
          samples.map((s) => ({
            id: uid(3, s.n),
            clientId: uid(2, s.n),
            bookTitle: s.title,
            pmId: pm,
            amId: am,
            stage: "production" as const,
            revisionPolicy: s.revisionPolicy,
            platforms: s.revisionPolicy === null ? null : "Amazon KDP, Apple Books",
          })),
        )
        .onConflictDoNothing();

      // Client-facing tasks.
      await tx
        .insert(tasks)
        .values(
          [
            {
              id: uid(4, 1),
              projectId: uid(3, 1),
              title: "Cover",
              clientType: "cover" as const,
              stage: "in_progress" as const,
              dueDate: "2026-12-08",
              clientNextStep: "PM reviews the concept",
            },
            {
              id: uid(4, 2),
              projectId: uid(3, 1),
              title: "Editorial review",
              clientType: "editorial_review" as const,
              stage: "in_progress" as const,
              dueDate: "2026-12-11",
              clientNextStep: "Editor finishes the report",
            },
            {
              id: uid(4, 3),
              projectId: uid(3, 2),
              title: "Cover",
              clientType: "cover" as const,
              version: 2,
              stage: "waiting" as const,
              waitingSince: "2026-11-18",
              dueDate: "2026-11-25",
              clientNextStep: "Client approves or requests changes",
            },
            {
              id: uid(4, 4),
              projectId: uid(3, 3),
              title: "Editorial review",
              description: "Ask editorial for a replacement editor",
              clientType: "editorial_review" as const,
              stage: "in_progress" as const,
              waitingSince: "2026-11-06",
              dueDate: "2026-11-20",
              clientNextStep: "PM confirms a new date",
            },
          ].map((task) => ({
            version: 1,
            ...task,
            assigneeId: pm,
            priority: "medium" as const,
            estimatedHours: 1,
          })),
        )
        .onConflictDoNothing();

      await tx
        .insert(deliverableVersions)
        .values(
          [1, 1, 2, 1].map((number, i) => ({
            id: uid(7, i + 1),
            deliverableId: uid(4, i + 1),
            number,
          })),
        )
        .onConflictDoNothing();

      // The second cover was reviewed and sent, which is why it is with the client.
      await tx
        .insert(versionEvents)
        .values(
          (["submitted", "approved", "sent_to_client"] as const).map((kind, i) => ({
            id: uid(8, i + 1),
            versionId: uid(7, 3),
            kind,
            actorId: pm,
            checks:
              kind === "approved"
                ? (Object.fromEntries(COVER_CHECKS.map((c) => [c.key, true])) as CoverChecks)
                : undefined,
          })),
        )
        .onConflictDoNothing();

      await tx
        .insert(tasks)
        .values([
          {
            id: uid(6, 1),
            projectId: uid(3, 3),
            assigneeId: pm,
            title: "Agree a new review date with editorial",
            priority: "high",
            estimatedHours: 1,
            dueDate: "2026-12-02",
          },
          {
            id: uid(6, 2),
            projectId: uid(3, 2),
            assigneeId: pm,
            title: "Follow up on cover approval",
            priority: "medium",
            estimatedHours: 0.5,
            dueDate: "2026-11-27",
          },
        ])
        .onConflictDoNothing();

      await tx
        .insert(timelineEntries)
        .values([
          {
            id: uid(5, 1),
            projectId: uid(3, 3),
            occurredAt: new Date("2026-11-23T10:00:00Z"),
            recordedByType: "staff",
            recordedByStaffId: pm,
            kind: "note",
            summary: "Editor unavailable, report delayed.",
          },
          {
            id: uid(5, 2),
            projectId: uid(3, 3),
            occurredAt: new Date("2026-11-27T15:00:00Z"),
            recordedByType: "staff",
            recordedByStaffId: pm,
            kind: "call",
            summary: "Client complained that the review is late.",
            clientSafe: true,
          },
        ])
        .onConflictDoNothing();
    });
    console.log("Sample data is in place.");
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
