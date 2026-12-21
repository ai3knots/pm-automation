import { refreshCardBrief } from "@/server/card-brief";
import { route } from "@/server/route";

// Writes what the client said in their brief into the card's description again.
export const POST = route(
  async ({ db, staff, params }) => {
    await refreshCardBrief(db, staff, params.id);
    return { ok: true };
  },
  { access: "anyone" },
);
