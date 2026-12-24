import { erpFromEnv } from "@/server/erp/client";
import { erpOverview } from "@/server/erp/import";
import { route } from "@/server/route";

// The connection, the ERP's projects and who matches. Admins only: it names every client project.
export const GET = route(({ db }) => erpOverview(db, erpFromEnv()), { require: "agent.admin" });
