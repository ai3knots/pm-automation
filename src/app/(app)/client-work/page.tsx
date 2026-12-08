import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { ClientWorkView } from "@/components/board/client-work-view";
import { getDb } from "@/db";
import { listClientTasks } from "@/server/boards";

export const metadata: Metadata = { title: "Client work" };

export default async function ClientWorkPage({ searchParams }: PageProps<"/client-work">) {
  const staff = await requireStaff();
  const mine = (await searchParams).view === "mine";
  const initial = await listClientTasks(getDb(), staff, { mine });
  return (
    <ClientWorkView
      key={String(mine)}
      viewer={{ id: staff.id, role: staff.role }}
      mine={mine}
      initial={initial}
    />
  );
}
