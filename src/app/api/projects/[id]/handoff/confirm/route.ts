import { confirmHandoff } from "@/server/handoff";
import { route } from "@/server/route";

export const POST = route(({ db, staff, params }) => confirmHandoff(db, staff, params.id));
