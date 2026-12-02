import { getBookDetails, saveBookDetails } from "@/server/book-details";
import { route } from "@/server/route";

export const GET = route(({ db, params }) => getBookDetails(db, params.id));
export const PATCH = route(async ({ db, staff, params, body }) =>
  saveBookDetails(db, staff, params.id, await body()),
);
