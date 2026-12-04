import { getLead, updateLead } from "@/server/leads";
import { route } from "@/server/route";

export const GET = route(({ db, staff, params }) => getLead(db, staff, params.id), {
  access: "leads",
});
export const PATCH = route(
  async ({ db, staff, params, body }) => updateLead(db, staff, params.id, await body()),
  { access: "leads" },
);
