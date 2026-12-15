import { getProjectEmail } from "@/server/mail";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getProjectEmail(db, params.id, params.emailId));
