import { getClientHistory } from "@/server/client-history";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, params, query }) => getClientHistory(db, staff, params.id, Object.fromEntries(query)),
  { require: "client_comms.read" },
);
