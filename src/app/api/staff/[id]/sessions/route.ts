import { extractClientIp } from "@/server/ip-allowlist";
import { route } from "@/server/route";
import { revokeStaffSessions } from "@/server/staff";

export const DELETE = route(
  ({ db, staff, params, request }) =>
    revokeStaffSessions(db, staff, params.id, {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "staff.manage" },
);
