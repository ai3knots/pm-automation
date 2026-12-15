// Loads the three made-up sample projects from docs/step-1-record.md.
// Safe to run again: rows that already exist are left as they are.
import { existsSync } from "node:fs";

import { createDb, createPool } from "./client";
import {
  clients,
  projects,
  staffUsers,
  tasks,
  timelineEntries,
} from "./schema";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const uid = (group: number, n: number) =>
  `00000000-0000-4000-8000-${String(group * 1000 + n).padStart(12, "0")}`;

const pm = uid(1, 1);
const am = uid(1, 2);

const samples = [
  { n: 1, client: "Sample Client A", title: "The Salt Road", platforms: "Amazon KDP, Apple Books" },
  { n: 2, client: "Sample Client B", title: "Quiet Orchard", platforms: "Amazon KDP, Apple Books" },
  // Left unconfirmed, to show how a missing answer looks.
  { n: 3, client: "Sample Client C", title: "Northbound", platforms: null },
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
            platforms: s.platforms,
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
            ...task,
            assigneeId: pm,
            priority: "medium" as const,
            estimatedHours: 1,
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
