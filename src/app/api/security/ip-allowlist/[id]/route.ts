import {
  deleteIpAllowlistEntry,
  extractClientIp,
  updateIpAllowlistEntry,
} from "@/server/ip-allowlist";
import { route } from "@/server/route";

export const PATCH = route(
  async ({ db, staff, params, body, request }) =>
    updateIpAllowlistEntry(db, staff, params.id, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "security.manage" },
);

export const DELETE = route(
  ({ db, staff, params, request }) =>
    deleteIpAllowlistEntry(db, staff, params.id, {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "security.manage" },
);
