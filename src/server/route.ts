// Shared wrapper for API routes: sign-in check, same-origin check and error responses.
import "server-only";

import { actorMeets, getStaff, type StaffRequirement } from "@/auth/session";
import { getDb } from "@/db";
import type { Db } from "@/db/client";
import type { Actor, Capability } from "@/lib/rbac";
import type { Access } from "@/lib/roles";

import { AppError } from "./errors";
import { requireOpenProject } from "./project-access";

type Context = {
  db: Db;
  staff: Actor;
  params: Record<string, string>;
  query: URLSearchParams;
  body: () => Promise<unknown>;
  /** For what is not JSON, such as an uploaded file. */
  request: Request;
};

function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return origin !== null && URL.parse(origin)?.host === request.headers.get("host");
}

/**
 * Open to account management and admins unless a route says otherwise, so a new
 * route is never open to everyone by oversight. Services still apply their own rules.
 */
export function route(
  handler: (context: Context) => Promise<unknown>,
  {
    require: req,
    access,
  }: { require?: Capability | "authenticated"; access?: Access } = {},
) {
  const requirement: StaffRequirement = req ?? access ?? "accounts";
  return async (request: Request, context: { params: Promise<Record<string, string>> }) => {
    try {
      // Stops other websites from making changes with a signed-in user's cookie.
      if (request.method !== "GET" && !isSameOrigin(request)) {
        throw new AppError(403, "Request blocked");
      }
      const staff = await getStaff();
      if (!staff) throw new AppError(401, "Sign in to continue");
      if (!actorMeets(staff, requirement)) {
        throw new AppError(403, "Your role does not have access to this");
      }
      // An address without an id has none.
      const params = (await context.params) ?? {};
      const url = new URL(request.url);
      // Their role may read some projects. This one has to be among them.
      if (params.id && url.pathname.startsWith("/api/projects/")) await requireOpenProject(getDb(), staff, params.id);
      const result = await handler({
        db: getDb(),
        staff,
        params,
        query: url.searchParams,
        request,
        body: () =>
          request.json().catch(() => {
            throw new AppError(400, "The request body must be JSON");
          }),
      });
      // A handler that answers with something other than JSON, such as a file or SSE stream, builds it itself.
      if (result instanceof Response) return result;
      return Response.json(result, { status: request.method === "POST" ? 201 : 200 });
    } catch (error) {
      if (error instanceof AppError) {
        return Response.json({ error: error.message }, { status: error.status });
      }
      console.error(error);
      return Response.json({ error: "Something went wrong" }, { status: 500 });
    }
  };
}
