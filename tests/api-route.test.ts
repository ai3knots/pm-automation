// The wrapper around every API route, for addresses with and without an id.
import { describe, expect, it, vi } from "vitest";

const { requireOpenProject } = vi.hoisted(() => ({ requireOpenProject: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/auth/session", () => ({ getStaff: async () => ({ id: "s" }), actorMeets: () => true }));
vi.mock("@/db", () => ({ getDb: () => ({}) }));
vi.mock("../src/server/project-access", () => ({ requireOpenProject }));

import { AppError } from "../src/server/errors";
import { route } from "../src/server/route";

const GET = route(async ({ params }) => ({ id: params.id ?? null }), { require: "authenticated" });
const call = (path: string, params?: Record<string, string>) =>
  GET(new Request(`http://localhost${path}`), { params: Promise.resolve(params as Record<string, string>) });

describe("route", () => {
  it("answers an address that has no id", async () => {
    const response = await call("/api/notifications");
    expect(response.status).toBe(200);
    expect(requireOpenProject).not.toHaveBeenCalled();
  });

  it("asks whether the project may be opened, for a project's address only", async () => {
    expect((await call("/api/clients/c1", { id: "c1" })).status).toBe(200);
    expect(requireOpenProject).not.toHaveBeenCalled();
    expect((await call("/api/projects/p1/files", { id: "p1" })).status).toBe(200);
    expect(requireOpenProject).toHaveBeenCalledWith({}, { id: "s" }, "p1");
    requireOpenProject.mockRejectedValueOnce(new AppError(404, "Project not found"));
    expect((await call("/api/projects/p2/files", { id: "p2" })).status).toBe(404);
  });
});
