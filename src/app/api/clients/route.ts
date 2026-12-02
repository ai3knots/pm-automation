import { createClient, listClients } from "@/server/clients";
import { route } from "@/server/route";

export const GET = route(({ db }) => listClients(db));
export const POST = route(async ({ db, body }) => createClient(db, await body()));
