import type { Metadata } from "next";

import { requireStaff } from "@/auth/session";
import { NotificationsView } from "@/components/notifications/notifications-view";
import { getDb } from "@/db";
import { listNotifications } from "@/server/notifications";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const staff = await requireStaff("anyone");
  const initialData = await listNotifications(getDb(), staff.id, { limit: 100 });
  return <NotificationsView initialData={initialData} />;
}
