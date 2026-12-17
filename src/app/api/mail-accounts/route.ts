import { createMailAccount, listMailAccounts } from "@/server/mail/accounts";
import { route } from "@/server/route";

export const GET = route(
  async ({ db }) => ({ accounts: await listMailAccounts(db) }),
  { require: "agent.admin" },
);

export const POST = route(
  async ({ db, body }) => createMailAccount(db, await body()),
  { require: "agent.admin" },
);
