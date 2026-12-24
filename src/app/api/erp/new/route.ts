import { z } from "zod";

import { erpFromEnv } from "@/server/erp/client";
import { setNewProjects } from "@/server/erp/sync";
import { AppError } from "@/server/errors";
import { route } from "@/server/route";
import { parse } from "@/server/validation";

const input = z.strictObject({ on: z.boolean() });

// Switches the arrival of new ERP projects on or off. Nothing is written to the ERP.
export const POST = route(
  async ({ db, staff, body }) => {
    const erp = erpFromEnv();
    if (!erp) throw new AppError(503, "The ERP is not set up on this server");
    return { newProjects: await setNewProjects(db, staff, erp, parse(input, await body()).on) };
  },
  { require: "agent.admin" },
);
