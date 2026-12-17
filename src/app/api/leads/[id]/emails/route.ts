import { listLeadEmails } from "@/server/mail";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff, params }) => listLeadEmails(db, staff, params.id),
  { require: "client_comms.read" },
);
