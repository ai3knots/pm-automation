import { eq } from "drizzle-orm";

import { mailAccounts } from "@/db/schema";
import { AppError } from "@/server/errors";
import { syncMailboxAccount } from "@/server/mail";
import { route } from "@/server/route";
import { parseId } from "@/server/validation";

export const POST = route(
  async ({ db, params }) => {
    const id = parseId(params.id);
    const [account] = await db.select().from(mailAccounts).where(eq(mailAccounts.id, id));
    if (!account) throw new AppError(404, "Mail account not found");
    return syncMailboxAccount(db, account);
  },
  { require: "agent.admin" },
);
