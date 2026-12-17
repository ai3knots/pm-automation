import { extractClientIp } from "@/server/ip-allowlist";
import { route } from "@/server/route";
import { listStaff, updateOrgChartReporting } from "@/server/staff";

export const GET = route(
  ({ db, staff }) => listStaff(db, staff),
  { require: "staff.read" },
);

export const PATCH = route(
  async ({ db, staff, body, request }) =>
    updateOrgChartReporting(db, staff, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "staff.manage" },
);
