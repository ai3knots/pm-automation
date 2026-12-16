import { gmailMailbox } from "@/server/mail/gmail";
import { clientEmailInfo, emailClient } from "@/server/mail/client";
import { route } from "@/server/route";

// Who an email from this book's page would go to, and whether this person may send it.
export const GET = route(({ db, staff, params }) => clientEmailInfo(db, staff, params.id));

// The account team emails the client, at the address on their record.
export const POST = route(async ({ db, staff, params, body }) =>
  emailClient(db, () => gmailMailbox(), staff, params.id, await body()),
);
