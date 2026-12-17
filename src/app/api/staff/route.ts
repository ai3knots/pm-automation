import { DEPARTMENTS, type Department } from "@/lib/roles";
import { extractClientIp } from "@/server/ip-allowlist";
import { route } from "@/server/route";
import { createStaff, listStaff } from "@/server/staff";

export const GET = route(
  ({ db, staff, query }) => {
    const search = query.get("search") ?? undefined;
    const deptParam = query.get("department");
    const department =
      deptParam && (DEPARTMENTS as readonly string[]).includes(deptParam)
        ? (deptParam as Department)
        : undefined;
    const activeParam = query.get("isActive");
    const isActive =
      activeParam === "true" ? true : activeParam === "false" ? false : undefined;
    const roleId = query.get("roleId") ?? undefined;
    return listStaff(db, staff, { search, department, isActive, roleId });
  },
  { require: "staff.read" },
);

export const POST = route(
  async ({ db, staff, body, request }) =>
    createStaff(db, staff, await body(), {
      ipAddress: extractClientIp(request.headers),
      userAgent: request.headers.get("user-agent"),
    }),
  { require: "staff.manage" },
);
