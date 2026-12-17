import { provisionDeal } from "@/server/provisioning";
import { route } from "@/server/route";

export const POST = route(
  async ({ db, staff, params, request }) => {
    const raw = await request.json().catch(() => ({}));
    return provisionDeal(db, staff, params.id, raw);
  },
  { require: "projects.write" },
);
