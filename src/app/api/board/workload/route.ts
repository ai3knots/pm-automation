import { getWorkloadStrip } from "@/server/boards";
import { route } from "@/server/route";

export const GET = route(
  async ({ db, staff }) => getWorkloadStrip(db, staff),
  { require: "tasks.read" },
);
