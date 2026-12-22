import { extractClientIp } from "@/server/client-ip";
import { route } from "@/server/route";
import { resetStaffPassword } from "@/server/staff";

export const POST = route(
  async ({ db, staff, params, body, request }) =>
    resetStaffPassword(db, staff, params.id, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "staff.manage" },
);
