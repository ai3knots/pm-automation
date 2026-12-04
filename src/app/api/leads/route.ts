import { createLead, listLeads } from "@/server/leads";
import { route } from "@/server/route";

// The service decides which leads each person sees.
export const GET = route(({ db, staff }) => listLeads(db, staff), { access: "leads" });
export const POST = route(async ({ db, staff, body }) => createLead(db, staff, await body()), {
  access: "leads",
});
