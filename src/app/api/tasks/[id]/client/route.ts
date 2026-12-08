import { getClientWork } from "@/server/client-tasks";
import { route } from "@/server/route";

// What the client is told about a card. Account management only, unlike the card itself.
export const GET = route(({ db, params }) => getClientWork(db, params.id));
