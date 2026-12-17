import { deleteMailAccount, updateMailAccount } from "@/server/mail/accounts";
import { route } from "@/server/route";

export const PATCH = route(
  async ({ db, params, body }) => updateMailAccount(db, params.id, await body()),
  { require: "agent.admin" },
);

export const DELETE = route(
  async ({ db, params }) => deleteMailAccount(db, params.id),
  { require: "agent.admin" },
);
