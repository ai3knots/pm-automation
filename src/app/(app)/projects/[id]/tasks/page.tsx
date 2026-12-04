import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { TaskBoardView } from "@/components/tasks/task-board-view";
import { managesAccounts } from "@/lib/roles";
import { loadProject, loadTaskBoard } from "@/server/page-data";

export async function generateMetadata({
  params,
}: PageProps<"/projects/[id]/tasks">): Promise<Metadata> {
  return { title: `Tasks: ${(await loadTaskBoard((await params).id)).project.bookTitle}` };
}

export default async function TaskBoardPage({ params }: PageProps<"/projects/[id]/tasks">) {
  const staff = await requireStaff("anyone");
  const { id } = await params;
  const board = await loadTaskBoard(id);
  // The whole record, and the screens that go with it, are for account management only.
  const record = managesAccounts(staff.role) ? await loadProject(id) : null;
  return (
    <TaskBoardView
      key={id}
      viewer={{ id: staff.id, role: staff.role }}
      record={record}
      initialBoard={board}
    />
  );
}
