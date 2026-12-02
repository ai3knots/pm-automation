import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { DeliverablesView } from "@/components/board/deliverables-view";
import { getDb } from "@/db";
import { listBoardDeliverables } from "@/server/boards";

export const metadata: Metadata = { title: "Deliverables" };

export default async function DeliverablesPage({ searchParams }: PageProps<"/deliverables">) {
  const staff = await requireStaff();
  const mine = (await searchParams).view === "mine";
  const cards = await listBoardDeliverables(getDb(), staff, { mine });
  return <DeliverablesView key={String(mine)} mine={mine} initialCards={cards} />;
}
