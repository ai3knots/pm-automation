import { releaseLead } from "@/server/leads";
import { route } from "@/server/route";

export const POST = route(
  async ({ db, staff, params, request }) => {
    const raw = await request.json().catch(() => ({}));
    return releaseLead(db, staff, params.id, raw);
  },
  { require: "leads.write" },
);
