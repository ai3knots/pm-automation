import { z } from "zod";

import { erpFromEnv } from "@/server/erp/client";
import { setSending } from "@/server/erp/sync";
import { AppError } from "@/server/errors";
import { route } from "@/server/route";
import { parse } from "@/server/validation";

const input = z.strictObject({ on: z.boolean() });

// Switches the sending of our changes to the ERP on or off. Admins only: it lets this system write there.
export const POST = route(
  async ({ db, body }) => {
    if (!erpFromEnv()) throw new AppError(503, "The ERP is not set up on this server");
    return { sending: await setSending(db, parse(input, await body()).on) };
  },
  { require: "agent.admin" },
);
