import { decideProposal } from "@/server/agent/proposals";
import { route } from "@/server/route";

export const PATCH = route(async ({ db, staff, params, body }) =>
  decideProposal(db, staff, params.id, await body()),
);
