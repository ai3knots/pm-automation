import { extractClientIp } from "@/server/ip-allowlist";
import { createRole, listRoles } from "@/server/roles-admin";
import { route } from "@/server/route";

export const GET = route(
  ({ db }) => listRoles(db),
  { require: "staff.read" },
);

export const POST = route(
  async ({ db, staff, body, request }) =>
    createRole(db, staff, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "roles.manage" },
);
