import { markNotificationRead } from "@/server/notifications";
import { route } from "@/server/route";

export const POST = route(
  async ({ db, staff, params }) => markNotificationRead(db, staff.id, params.id),
  { require: "authenticated" },
);
