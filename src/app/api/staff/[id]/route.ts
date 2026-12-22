import { extractClientIp } from "@/server/client-ip";
import { route } from "@/server/route";
import { updateStaff } from "@/server/staff";

export const PATCH = route(
  async ({ db, staff, params, body, request }) =>
    updateStaff(db, staff, params.id, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "staff.manage" },
);
