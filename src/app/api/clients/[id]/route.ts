import { getClient, updateClient } from "@/server/clients";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getClient(db, params.id));
export const PATCH = route(async ({ db, params, body }) => updateClient(db, params.id, await body()));
