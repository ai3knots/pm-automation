import { testMailAccountConnection } from "@/server/mail/accounts";
import { route } from "@/server/route";

export const POST = route(
  async ({ db, params }) => testMailAccountConnection(db, params.id),
  { require: "agent.admin" },
);
