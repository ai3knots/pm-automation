import { route } from "@/server/route";
import { createStaff, listStaff } from "@/server/staff";

// Any signed-in staff member can list colleagues; only an admin can add them.
export const GET = route(({ db }) => listStaff(db));
export const POST = route(async ({ db, staff, body }) => createStaff(db, staff, await body()));
