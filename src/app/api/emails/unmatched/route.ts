import { listUnmatchedEmails } from "@/server/mail";
import { route } from "@/server/route";

// Mail no client could be matched to, for account management to place.
export const GET = route(({ db }) => listUnmatchedEmails(db));
