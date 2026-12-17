import { getLeadSource, updateLeadSource } from "@/server/brands";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getLeadSource(db, params.id), { require: "authenticated" });

export const PATCH = route(
  async ({ db, staff, params, body }) => updateLeadSource(db, staff, params.id, await body()),
  { require: "projects.financials.read" },
);
