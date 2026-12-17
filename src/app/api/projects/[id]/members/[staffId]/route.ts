import { AppError } from "@/server/errors";
import { removeProjectMember } from "@/server/project-members";
import { route } from "@/server/route";

export const DELETE = route(
  async ({ db, staff, params, request }) => {
    const raw = await request.text();
    let payload: unknown = {};
    if (raw.trim()) {
      try {
        payload = JSON.parse(raw);
      } catch {
        throw new AppError(400, "The request body must be JSON");
      }
    }
    return removeProjectMember(db, staff, params.id, params.staffId, payload);
  },
  { require: "projects.team.assign" },
);
