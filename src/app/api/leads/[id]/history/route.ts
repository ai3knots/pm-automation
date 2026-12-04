import { listLeadHistory } from "@/server/leads";
import { route } from "@/server/route";

export const GET = route(({ db, staff, params }) => listLeadHistory(db, staff, params.id), {
  access: "leads",
});
