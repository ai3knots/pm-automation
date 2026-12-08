import { removeDiscoveryNote } from "@/server/call-prep";
import { route } from "@/server/route";

export const DELETE = route(({ db, staff, params }) =>
  removeDiscoveryNote(db, staff, params.id, params.noteId),
);
