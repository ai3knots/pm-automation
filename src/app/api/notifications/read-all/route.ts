import { markAllNotificationsRead } from "@/server/notifications";
import { route } from "@/server/route";

export const POST = route(
  async ({ db, staff }) => markAllNotificationsRead(db, staff.id),
  { require: "authenticated" },
);
