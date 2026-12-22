import { route } from "@/server/route";
import { getToday } from "@/server/today";

export const GET = route(({ db, staff }) => getToday(db, staff), { require: "client_comms.read" });
