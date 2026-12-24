import { erpFromEnv } from "@/server/erp/client";
import { importProject, previewImport } from "@/server/erp/import";
import { AppError } from "@/server/errors";
import { route } from "@/server/route";

function source(id: string) {
  const erp = erpFromEnv();
  if (!erp) throw new AppError(503, "The ERP is not set up on this server");
  if (!/^\d{1,9}$/.test(id)) throw new AppError(404, "That is not an ERP project");
  return { erp, erpId: Number(id) };
}

// GET shows what would come in. POST brings it in. Neither writes to the ERP.
export const GET = route(
  ({ db, staff, params }) => {
    const { erp, erpId } = source(params.id);
    return previewImport(db, staff, erp, erpId);
  },
  { require: "agent.admin" },
);

export const POST = route(
  async ({ db, staff, params, body }) => {
    const { erp, erpId } = source(params.id);
    return importProject(db, staff, erp, erpId, await body());
  },
  { require: "agent.admin" },
);
