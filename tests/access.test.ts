// Pages and API routes are closed to task-only roles unless they say otherwise.
// This lists every one that says otherwise, so that opening another is a
// decision someone makes here and not something that slips in.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const files = (root: string, name: string) =>
  (readdirSync(root, { recursive: true }) as string[])
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path.endsWith(`/${name}`) || path === name)
    .sort()
    .map((path) => ({ path, source: readFileSync(join(root, path), "utf8") }));

// These check callers their own way: sign-in itself, the voice platform's secret (and a
// session token for tools), and the signature on ElevenLabs' post-call messages.
const OWN_GUARD = [
  "agent/inbound/route.ts",
  "agent/post-call/route.ts",
  "agent/tools/[tool]/route.ts",
  "auth/[...all]/route.ts",
  "erp/webhook/route.ts",
];

describe("API routes", () => {
  const routes = files("src/app/api", "route.ts");

  it("all go through the staff wrapper, apart from those with their own checks", () => {
    const without = routes
      .filter(({ source }) => !source.includes('from "@/server/route"'))
      .map(({ path }) => path)
      .sort();
    expect(without).toEqual(OWN_GUARD);
    const source = (path: string) => routes.find((r) => r.path === path)!.source;
    expect(source("agent/inbound/route.ts")).toContain("secretMatches(");
    expect(source("agent/post-call/route.ts")).toContain("signatureMatches(");
    expect(source("erp/webhook/route.ts")).toContain("receiveErpWebhook(");
    for (const { path, source } of routes.filter((r) => !OWN_GUARD.includes(r.path))) {
      const handlers = source.match(/export const (GET|POST|PUT|PATCH|DELETE)\b/g) ?? [];
      expect(handlers.length, path).toBeGreaterThan(0);
      expect(source.match(/=\s*route\(/g) ?? [], path).toHaveLength(handlers.length);
    }
  });

  it("open only these beyond account management", () => {
    const opened = routes.filter(({ source }) => /\baccess:/.test(source)).map(({ path }) => path);
    // All but My work check, project by project and card by card, who may see and do what.
    expect(opened).toEqual([
      "attachments/[id]/route.ts",
      "comments/[id]/route.ts",
      // Clients: front sales too, and each only the clients that are theirs to see.
      "leads/[id]/route.ts",
      "leads/route.ts",
      "mentions/[id]/route.ts",
      "my-work/route.ts",
      "projects/[id]/board/route.ts",
      "projects/[id]/tasks/route.ts",
      "tasks/[id]/attachments/route.ts",
      "tasks/[id]/brief/route.ts",
      "tasks/[id]/comments/route.ts",
      "tasks/[id]/route.ts",
    ]);
  });
});

describe("signed-in pages", () => {
  const pages = files("src/app/(app)", "page.tsx");

  it("each check who is asking", () => {
    for (const { path, source } of pages) {
      expect(source, path).toMatch(/requireStaff\(|load(Project|Lead)\(/);
    }
  });

  it("open only these beyond account management", () => {
    const asking = (what: string) =>
      pages.filter(({ source }) => source.includes(`requireStaff("${what}")`)).map((p) => p.path);
    expect(asking("anyone")).toEqual([
      "account/page.tsx",
      "my-work/page.tsx",
      "notifications/page.tsx",
      "projects/[id]/tasks/[taskId]/page.tsx",
      "projects/[id]/tasks/page.tsx",
    ]);
    // The list, the overview and the files, each with only what the team may know.
    expect(asking("projects")).toEqual([
      "projects/(list)/page.tsx",
      "projects/[id]/files/page.tsx",
      "projects/[id]/page.tsx",
    ]);
    expect(asking("leads")).toEqual(["clients/[id]/page.tsx"]);
    expect(asking("staff.read")).toEqual(["staff/page.tsx"]);
  });
});
