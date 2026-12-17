import { createAuditThread, listAuditThreads } from "@/server/ai/harness/client-audit";
import { AppError } from "@/server/errors";
import { route } from "@/server/route";
import { auditThreadCreate, parseComms } from "@/server/validation-comms";

export const GET = route(
  async ({ db, staff, query }) => {
    const clientId = query.get("clientId");
    if (!clientId) throw new AppError(400, "clientId is required");
    const projectId = query.get("projectId");
    return listAuditThreads(db, staff, clientId, projectId);
  },
  { require: "client_comms.read" },
);

export const POST = route(
  async ({ db, staff, body }) => {
    const input = parseComms(auditThreadCreate, await body());
    return createAuditThread(db, staff, input);
  },
  { require: "client_comms.read" },
);
