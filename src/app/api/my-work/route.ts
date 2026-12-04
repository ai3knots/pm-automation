import { getMyWork } from "@/server/my-work";
import { route } from "@/server/route";

// Everyone has a My work; the service decides what is on it.
export const GET = route(({ db, staff }) => getMyWork(db, staff), { access: "anyone" });
