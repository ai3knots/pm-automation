import { submitHandoff } from "@/server/handoff";
import { route } from "@/server/route";

export const POST = route(({ db, staff, params }) => submitHandoff(db, staff, params.id));
