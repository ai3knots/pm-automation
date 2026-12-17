import { listNotifications } from "@/server/notifications";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, query }) =>
    listNotifications(db, staff.id, {
      ...(query.get("unreadOnly") ? { unreadOnly: query.get("unreadOnly") } : {}),
      ...(query.get("limit") ? { limit: query.get("limit") } : {}),
    }),
  { require: "authenticated" },
);
