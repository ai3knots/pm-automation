import { erpFromEnv } from "@/server/erp/client";
import { syncErp } from "@/server/erp/sync";
import { AppError } from "@/server/errors";
import { route } from "@/server/route";

// "Check now": looks at every imported project at once, without waiting for the worker.
export const POST = route(
  ({ db }) => {
    const erp = erpFromEnv();
    if (!erp) throw new AppError(503, "The ERP is not set up on this server");
    return syncErp(db, erp, { full: true });
  },
  { require: "agent.admin" },
);
