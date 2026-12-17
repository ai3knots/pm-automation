import { getAutonomyReadiness, listHarnessRuns } from "@/server/ai/harness/traces";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, query }) => ({
    runs: await listHarnessRuns(db, {
      limit: Number(query.get("limit")) || 25,
      projectId: query.get("projectId") ?? undefined,
      clientId: query.get("clientId") ?? undefined,
      agent: query.get("agent") ?? undefined,
    }),
    readiness: await getAutonomyReadiness(db),
  }),
  { require: "agent.admin" },
);
