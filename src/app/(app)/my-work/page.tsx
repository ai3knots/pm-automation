import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { TodayView } from "@/components/today/today-view";
import { getDb } from "@/db";
import { getMyWork } from "@/server/my-work";
import { businessTimeZone } from "@/server/time-zone";
import { getToday, seesToday } from "@/server/today";

export const metadata: Metadata = { title: "Today" };

export default async function MyWorkPage() {
  const staff = await requireStaff("anyone");
  const db = getDb();
  const [work, today] = await Promise.all([
    getMyWork(db, staff),
    seesToday(staff) ? getToday(db, staff) : null,
  ]);
  return <TodayView initialWork={work} initialToday={today} timeZone={businessTimeZone()} />;
}
