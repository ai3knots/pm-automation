import { updateRevisionItem } from "@/server/revision-work";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  updateRevisionItem(db, staff, params.id, await body()),
);
