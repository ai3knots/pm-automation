import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireStaff } from "@/auth/session";
import { CardView } from "@/components/tasks/card-view";
import { managesAccounts } from "@/lib/roles";
import { loadCard } from "@/server/page-data";

export async function generateMetadata({
  params,
}: PageProps<"/projects/[id]/tasks/[taskId]">): Promise<Metadata> {
  return { title: (await loadCard((await params).taskId)).task.title };
}

export default async function CardPage({ params }: PageProps<"/projects/[id]/tasks/[taskId]">) {
  const staff = await requireStaff("anyone");
  const { id, taskId } = await params;
  const card = await loadCard(taskId);
  if (card.project.id !== id) notFound();
  const manages = managesAccounts(staff.role);
  return (
    <CardView
      key={taskId}
      viewer={{ id: staff.id, role: staff.role }}
      seesProject={manages}
      initialCard={card}
    />
  );
}
