import { createLeadNote, deleteLeadNote, listLeadNotes, updateLeadNote } from "@/server/leads";
import { route } from "@/server/route";

export const GET = route(
  ({ db, staff, params }) => listLeadNotes(db, staff, params.id),
  { require: "leads.read" },
);

export const POST = route(
  async ({ db, staff, params, body }) => createLeadNote(db, staff, params.id, await body()),
  { require: "leads.write" },
);

export const PATCH = route(
  async ({ db, staff, params, query, body }) =>
    updateLeadNote(db, staff, params.id, query.get("noteId") ?? "", await body()),
  { require: "leads.write" },
);

export const DELETE = route(
  ({ db, staff, params, query }) => deleteLeadNote(db, staff, params.id, query.get("noteId") ?? ""),
  { require: "leads.write" },
);
