import { deleteEmailTemplate, updateEmailTemplate } from "@/server/email-templates";
import { route } from "@/server/route";

export const PATCH = route(
  async ({ db, params, body }) => updateEmailTemplate(db, params.id, await body()),
  { require: "agent.admin" },
);

export const DELETE = route(
  async ({ db, params }) => deleteEmailTemplate(db, params.id),
  { require: "agent.admin" },
);
