import { listRoles } from "@/server/roles";
import { route } from "@/server/route";

export const GET = route(({ db }) => listRoles(db), { require: "staff.read" });
