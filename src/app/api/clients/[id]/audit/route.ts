import { getClientAuditDossier } from "@/server/analytics/client-audit";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, params }) => getClientAuditDossier(db, staff, params.id),
  { require: "client_comms.read" },
);
