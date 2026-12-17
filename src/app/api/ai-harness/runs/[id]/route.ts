import { getHarnessRunDetail } from "@/server/ai/harness/traces";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getHarnessRunDetail(db, params.id), {
  require: "agent.admin",
});
