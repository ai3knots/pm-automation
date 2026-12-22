import { listHeldHandoffs } from "@/server/forms/handoff";
import { route } from "@/server/route";

// Sales handoffs the CRM did not turn into a project, for account management to vouch for.
export const GET = route(({ db }) => listHeldHandoffs(db));
