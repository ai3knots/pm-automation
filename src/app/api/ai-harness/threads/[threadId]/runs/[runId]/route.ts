import { getAuditThreadRunDetail } from "@/server/ai/harness/client-audit";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, params }) => getAuditThreadRunDetail(db, staff, params.threadId, params.runId),
  { require: "client_comms.read" },
);
