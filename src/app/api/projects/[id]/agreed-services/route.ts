import { getAgreedServices, saveAgreedServices } from "@/server/agreed-services";
import { route } from "@/server/route";

export const GET = route(({ db, staff, params }) => getAgreedServices(db, staff, params.id));
export const PATCH = route(async ({ db, staff, params, body }) =>
  saveAgreedServices(db, staff, params.id, await body()),
);
