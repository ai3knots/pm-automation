import { extractClientIp } from "@/server/ip-allowlist";
import { deleteRole, updateRole } from "@/server/roles-admin";
import { route } from "@/server/route";

export const PATCH = route(
  async ({ db, staff, params, body, request }) =>
    updateRole(db, staff, params.id, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "roles.manage" },
);

export const DELETE = route(
  ({ db, staff, params, request }) =>
    deleteRole(db, staff, params.id, {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "roles.manage" },
);
