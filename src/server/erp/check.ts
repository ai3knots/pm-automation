// A round of the sync from inside the web server: for "Check now", and for when
// the ERP says something changed.
import type { Db } from "../../db/client";
import { takeWaitingHandoffs } from "../forms/handoff";
import type { Mailbox } from "../mail";
import { gmailMailbox } from "../mail/gmail";
import type { erpFromEnv } from "./client";
import { syncErp } from "./sync";

function mailbox(): Mailbox | undefined {
  try {
    return gmailMailbox();
  } catch {
    return undefined;
  }
}

export async function checkErp(db: Db, erp: NonNullable<ReturnType<typeof erpFromEnv>>, options: { full?: boolean } = {}) {
  const result = await syncErp(db, erp, options);
  // A handoff may have been waiting for one of the projects just brought in.
  await takeWaitingHandoffs(db, { mailbox: mailbox() });
  return result;
}
