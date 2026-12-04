import { reopenLead } from "@/server/leads";
import { route } from "@/server/route";

export const POST = route(({ db, staff, params }) => reopenLead(db, staff, params.id), {
  access: "admin",
});
