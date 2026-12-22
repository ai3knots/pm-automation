import { createAuditThread, listAuditThreads } from "@/server/ai/harness/client-audit";
import { route } from "@/server/route";
import { auditThreadCreate, parseComms } from "@/server/validation-comms";

export const GET = route(
  async ({ db, staff, query }) => {
    // Without a client: the person's own chats about all their clients.
    return listAuditThreads(db, staff, query.get("clientId"), query.get("projectId"));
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
