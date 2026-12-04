import { closeLead } from "@/server/leads";
import { route } from "@/server/route";

export const POST = route(({ db, staff, params }) => closeLead(db, staff, params.id), {
  access: "leads",
});
