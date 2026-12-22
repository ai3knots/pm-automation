import { listLeads } from "@/server/leads";
import { route } from "@/server/route";

// The service decides which clients each person sees.
export const GET = route(({ db, staff }) => listLeads(db, staff), { access: "leads" });
