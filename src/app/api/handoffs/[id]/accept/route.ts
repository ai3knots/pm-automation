import { AppError } from "@/server/errors";
import { acceptHandoff } from "@/server/forms/handoff";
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

export const POST = route(async ({ db, staff, params }) => {
  const result = await acceptHandoff(db, params.id, staff.email, { mailbox: mailbox() });
  if (result.state === "held") throw new AppError(409, result.reason);
  return { projectId: result.projectId };
});
