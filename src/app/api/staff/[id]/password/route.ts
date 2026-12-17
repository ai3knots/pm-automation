import { extractClientIp } from "@/server/ip-allowlist";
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
