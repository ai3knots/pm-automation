import { getCallLine } from "@/server/call-line";
import { route } from "@/server/route";

export const GET = route(() => getCallLine(), { require: "client_comms.read" });
