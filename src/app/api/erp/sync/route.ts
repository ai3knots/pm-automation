import { erpFromEnv } from "@/server/erp/client";
import { syncErp } from "@/server/erp/sync";
import { AppError } from "@/server/errors";
import { takeWaitingHandoffs } from "@/server/forms/handoff";
import type { Mailbox } from "@/server/mail";
import { gmailMailbox } from "@/server/mail/gmail";
import { route } from "@/server/route";

function mailbox(): Mailbox | undefined {
  try {
    return gmailMailbox();
  } catch {
    return undefined;
  }
}

// "Check now": looks at every imported project at once, without waiting for the worker.
export const POST = route(
  async ({ db }) => {
    const erp = erpFromEnv();
    if (!erp) throw new AppError(503, "The ERP is not set up on this server");
    const result = await syncErp(db, erp, { full: true });
    // A handoff may have been waiting for one of the projects just brought in.
    await takeWaitingHandoffs(db, { mailbox: mailbox() });
    return result;
  },
  { require: "agent.admin" },
);
