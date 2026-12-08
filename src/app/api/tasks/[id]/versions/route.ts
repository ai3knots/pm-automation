import { route } from "@/server/route";
import { createVersion, listVersions } from "@/server/versions";

export const GET = route(({ db, params }) => listVersions(db, params.id));
export const POST = route(async ({ db, staff, params, body }) =>
  createVersion(db, staff, params.id, await body()),
);
