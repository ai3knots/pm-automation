import { claimLead } from "@/server/leads";
import { route } from "@/server/route";

export const POST = route(
  ({ db, staff, params }) => claimLead(db, staff, params.id),
  { require: "leads.write" },
);
