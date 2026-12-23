import { getCalls } from "@/server/calls";
import { route } from "@/server/route";

export const GET = route(({ db, staff }) => getCalls(db, staff), { require: "client_comms.read" });
