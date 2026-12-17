import {
  createIpAllowlistEntry,
  extractClientIp,
  getIpAllowlistState,
  toggleIpAllowlist,
} from "@/server/ip-allowlist";
import { route } from "@/server/route";

export const GET = route(
  ({ db, staff }) => getIpAllowlistState(db, staff),
  { require: "audit.read" },
);

export const PATCH = route(
  async ({ db, staff, body, request }) =>
    toggleIpAllowlist(db, staff, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "security.manage" },
);

export const POST = route(
  async ({ db, staff, body, request }) =>
    createIpAllowlistEntry(db, staff, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "security.manage" },
);
