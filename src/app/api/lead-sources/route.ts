import { createLeadSource, listLeadSources } from "@/server/brands";
import { route } from "@/server/route";

export const GET = route(
  ({ db, query }) => listLeadSources(db, { includeInactive: query.get("includeInactive") === "true" }),
  { require: "authenticated" },
);

export const POST = route(
  async ({ db, staff, body }) => createLeadSource(db, staff, await body()),
  { require: "projects.financials.read" },
);
