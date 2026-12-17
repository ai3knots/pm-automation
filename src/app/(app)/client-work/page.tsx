import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ClientWorkView, type BoardLayout } from "@/components/board/client-work-view";
import { getDb } from "@/db";
import { dateIn } from "@/lib/dates";
import { type BoardScope, getWorkloadStrip, listClientTasks } from "@/server/boards";
import { businessTimeZone } from "@/server/time-zone";

export const metadata: Metadata = { title: "Operations board" };

const VALID_SCOPES = new Set<BoardScope>(["client", "all", "internal"]);
const VALID_LAYOUTS = new Set<BoardLayout>(["board", "calendar", "list"]);

export default async function ClientWorkPage({ searchParams }: PageProps<"/client-work">) {
  const staff = await requireStaff();
  const params = await searchParams;
  const mine = params.view === "mine";
  const rawScope = typeof params.scope === "string" ? params.scope : "client";
  const scope: BoardScope = VALID_SCOPES.has(rawScope as BoardScope)
    ? (rawScope as BoardScope)
    : "client";
  const rawLayout = typeof params.layout === "string" ? params.layout : "board";
  const layout: BoardLayout = VALID_LAYOUTS.has(rawLayout as BoardLayout)
    ? (rawLayout as BoardLayout)
    : "board";
  const triage = typeof params.triage === "string" ? params.triage : "";
  const owner = typeof params.owner === "string" ? params.owner : "";

  const db = getDb();
  const [initial, workload] = await Promise.all([
    listClientTasks(db, staff, {
      mine,
      scope,
      needsAssignment: triage === "needs_assignment",
    }),
    getWorkloadStrip(db, staff),
  ]);
  const today = dateIn(businessTimeZone(), new Date());

  return (
    <ClientWorkView
      key={`${scope}-${mine}`}
      viewer={{ id: staff.id, role: staff.role }}
      mine={mine}
      scope={scope}
      layout={layout}
      initialTriage={triage}
      initialOwner={owner}
      today={today}
      initial={initial}
      initialWorkload={workload}
    />
  );
}
