import { route } from "@/server/route";
import { changeWorkspace, getWorkspace } from "@/server/workspace";

export const GET = route(async ({ db, staff, params }) => getWorkspace(db, staff, params.id), {
  require: "client_comms.read",
});

export const POST = route(
  async ({ db, staff, params, body }) => {
    await changeWorkspace(db, staff, params.id, await body());
    return { ok: true };
  },
  { require: "client_comms.read" },
);
