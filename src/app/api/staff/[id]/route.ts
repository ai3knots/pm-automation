import { extractClientIp } from "@/server/ip-allowlist";
import { route } from "@/server/route";
import { getStaffMember, updateStaff } from "@/server/staff";

export const GET = route(
  ({ db, staff, params }) => getStaffMember(db, staff, params.id),
  { require: "staff.read" },
);

export const PATCH = route(
  async ({ db, staff, params, body, request }) =>
    updateStaff(db, staff, params.id, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "staff.manage" },
);
