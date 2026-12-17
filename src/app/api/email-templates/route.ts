import { createEmailTemplate, listEmailTemplates } from "@/server/email-templates";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, query }) => ({
    templates: await listEmailTemplates(db, {
      brandId: query.get("brandId"),
      category: query.get("category"),
      activeOnly: query.get("activeOnly") === "true",
    }),
  }),
  { require: "client_comms.read" },
);

export const POST = route(
  async ({ db, body }) => createEmailTemplate(db, await body()),
  { require: "agent.admin" },
);
