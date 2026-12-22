import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { TaskWorkView } from "@/components/my-work/task-work-view";
import { TodayView } from "@/components/today/today-view";
import { getDb } from "@/db";
import { getMyWork } from "@/server/my-work";
import { businessTimeZone } from "@/server/time-zone";
import { getToday, seesToday } from "@/server/today";

export async function generateMetadata(): Promise<Metadata> {
  return { title: seesToday(await requireStaff("anyone")) ? "Today" : "My work" };
}

export default async function MyWorkPage() {
  const staff = await requireStaff("anyone");
  const db = getDb();
  if (!seesToday(staff)) return <TaskWorkView initialWork={await getMyWork(db, staff)} />;
  const [work, today] = await Promise.all([getMyWork(db, staff), getToday(db, staff)]);
  return <TodayView initialWork={work} initialToday={today} timeZone={businessTimeZone()} />;
}
