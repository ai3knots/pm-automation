import { listClientWork } from "@/server/client-tasks";
import { route } from "@/server/route";

// The staff view: includes internal fields and cancelled work. Cards are added as tasks.
export const GET = route(({ db, params }) =>
  listClientWork(db, params.id, { includeCancelled: true }),
);
