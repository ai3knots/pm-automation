// Photographs every screen, and the main forms and menus open on it, on a desktop
// and a phone, and checks each for sideways scrolling and serious accessibility faults. Run after the walk-through, which
// leaves the database full of examples.
// Usage: node screens.mjs <base url> <folder> [browser channel] [--strict]
import { mkdirSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright-core";

const [base, folder, channel = "msedge"] = process.argv.slice(2);
const strict = process.argv.includes("--strict");
const sizes = { desktop: { width: 1280, height: 900 }, phone: { width: 375, height: 812 } };
const problems = [];

const browser = await chromium.launch({ channel });
try {
  const context = await browser.newContext({ viewport: sizes.desktop });
  const page = await context.newPage();
  // Leaving a half-filled form asks first; here that is expected.
  page.on("dialog", (d) => d.accept());

  async function visit(path) {
    await page.goto(base + path);
    await page.waitForLoadState("networkidle");
  }

  const list = async (path) => (await context.request.get(`${base}/api${path}`)).json();

  // The signed-out screen first.
  const screens = [["sign-in", "/login"]];
  /** Photographs what is on screen and notes sideways scrolling and serious faults. */
  async function inspect(name, size, { kind = "screens", layer } = {}) {
    mkdirSync(`${folder}/${kind}/${size}`, { recursive: true });
    await page.screenshot({ path: `${folder}/${kind}/${size}/${name}.png`, fullPage: !layer });
    const sideways = (el) => el.scrollWidth - el.clientWidth;
    const overflow = Math.max(
      await page.locator("html").evaluate(sideways),
      layer ? await layer.evaluate(sideways) : 0,
    );
    if (overflow > 1) problems.push(`${name} (${size}): scrolls sideways by ${overflow}px`);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    for (const v of violations.filter((v) => ["serious", "critical"].includes(v.impact))) {
      problems.push(`${name} (${size}): ${v.id}, ${v.nodes.length} element(s): ${v.nodes[0].target}`);
    }
  }
  async function capture([name, path]) {
    for (const [size, viewport] of Object.entries(sizes)) {
      await page.setViewportSize(viewport);
      await visit(path);
      await inspect(name, size);
    }
  }
  /** The same checks with a form, question or menu open. */
  async function opened(name, path, open) {
    for (const [size, viewport] of Object.entries(sizes)) {
      await page.setViewportSize(viewport);
      await visit(path);
      await open();
      const layer = page.locator('[role="dialog"], [role="alertdialog"], [role="menu"]').last();
      await layer.waitFor();
      await page.waitForLoadState("networkidle");
      // Let the opening animation finish, so colours are measured as they settle.
      await page.waitForTimeout(500);
      await inspect(name, size, { kind: "open", layer });
    }
  }
  const press = (name, scope = page) => scope.getByRole("button", { name, exact: true }).first().click();
  await capture(screens[0]);

  await page.setViewportSize(sizes.desktop);
  await visit("/login");
  await page.getByLabel("Email").fill("admin@example.com");
  await page.getByLabel("Password").fill("temporary-admin-pass");
  // The walk-through has just tripped the sign-in limit on purpose.
  await page.waitForTimeout(11000);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/my-work");

  const projects = await list("/projects");
  const book = projects.find((p) => p.bookTitle === "End To End Book") ?? projects[0];
  const deliverables = await list(`/projects/${book.id}/deliverables`);
  const cover = deliverables.find((d) => d.type === "cover" && d.version > 1) ?? deliverables[0];

  const signedIn = [
    ["my-work", "/my-work"],
    ["projects", "/projects"],
    ["project-overview", `/projects/${book.id}`],
    ["plans", `/projects/${book.id}/plans`],
    ["briefs", `/projects/${book.id}/briefs`],
    ["handoff", `/projects/${book.id}/handoff`],
    ["deliverable", `/projects/${book.id}/deliverables/${cover.id}`],
    ["clients", "/clients"],
    ["client", `/clients/${book.clientId}`],
    ["staff", "/staff"],
    ["account", "/account"],
    // Added by the overhaul; skipped while they do not exist.
    ["projects-board", "/projects?view=board"],
    ["deliverables-board", "/deliverables"],
    ["brief-answers", `/projects/${book.id}/briefs/cover_design`],
    ["agent-inbox", "/agent-inbox"],
  ];
  for (const screen of signedIn) await capture(screen);

  // Work at the two points where a decision is recorded, one with very long
  // unbroken text, which must wrap rather than push a page sideways.
  async function post(path, data) {
    const response = await context.request.post(`${base}/api${path}`, { headers: { origin: base }, data });
    if (!response.ok()) throw new Error(`${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  }
  const long = "Unbroken".repeat(20);
  const add = (extra) => post(`/projects/${book.id}/deliverables`, { type: "cover", waitingOn: "team", ...extra });
  const toReview = await add({ name: long, internalNextStep: long, clientNextStep: long });
  await post(`/deliverables/${toReview.id}/review`, { action: "submit", version: 1 });
  const withClient = await add({ name: "With the client" });
  for (const action of ["submit", "approve", "send"]) {
    const checks = Object.fromEntries(
      ["instructionsFollowed", "fitsGenre", "spellingCorrect", "authorAndTitleAccurate", "frontAndBackConsistent", "professionallyPublishable"].map((k) => [k, true]),
    );
    await post(`/deliverables/${withClient.id}/review`, { action, version: 1, ...(action === "approve" ? { checks } : {}) });
  }
  // A book in trouble: the hold banner, a long concern and a cleared promise.
  await post(`/projects/${book.id}/health`, { rating: "yellow", reason: long });
  await post(`/projects/${book.id}/concerns`, { summary: long, severity: "major" });
  // A voice agent call with long suggestions waiting and something refused.
  await context.request.patch(`${base}/api/agent-flows/brief_gathering`, { headers: { origin: base }, data: { enabled: true } });
  const call = await post("/agent-sessions", { projectId: book.id, flow: "brief_gathering" });
  const platform = await browser.newContext();
  for (const [tool, data] of [
    ["record_consent", { aiAccepted: true, recordingAccepted: true }],
    ["propose_client_update", { summary: `${long} guaranteed bestseller` }],
    ["propose_correction", { target: "project", field: "genre", value: long }],
    ["propose_correction", { target: "project", field: "bookTitle", value: long }],
    ["propose_client_update", { summary: long }],
  ]) {
    await platform.request.post(`${base}/api/agent/tools/${tool}`, {
      headers: { "x-agent-secret": process.env.AGENT_PLATFORM_SECRET, "x-agent-session": call.token },
      data,
    });
  }
  await platform.close();
  await capture(["long-text-agent-inbox", "/agent-inbox"]);
  await opened("call-details", "/agent-inbox", () => press("Details"));
  await opened("approve-update", "/agent-inbox", () => page.getByRole("button", { name: /^Approve: An update/ }).first().click());
  await opened("turn-on-calls", "/agent-inbox", () => page.getByRole("button", { name: /^Turn on / }).first().click());
  await opened("record-consent", `/clients/${book.clientId}`, () => press("Record an answer"));
  const at = (d) => `/projects/${book.id}/deliverables/${d.id}`;
  await capture(["long-text-deliverable", at(toReview)]);
  await capture(["long-text-overview", `/projects/${book.id}`]);
  await capture(["long-text-my-work", "/my-work"]);
  await capture(["on-hold-plans", `/projects/${book.id}/plans`]);
  await capture(["on-hold-handoff", `/projects/${book.id}/handoff`]);
  await capture(["health-on-list", "/projects"]);

  const project = `/projects/${book.id}`;
  await opened("new-project", "/projects", () => press("New project"));
  await opened("move-menu", "/deliverables", () => page.getByRole("button", { name: /^Move .* to…$/ }).first().click());
  await opened("edit-project", project, () => press("Edit project"));
  await opened("add-deliverable", project, () => press("Add deliverable"));
  await opened("review", at(toReview), () => press("Approve"));
  await opened("client-changes", at(withClient), () => press("Client asked for changes"));
  await opened("edit-deliverable", at(withClient), () => press("Edit"));
  await opened("add-plan", `${project}/plans`, async () => {
    await press("Add purchased plan");
    await page.getByRole("dialog").getByLabel("Plan", { exact: true }).click();
    await page.getByRole("option", { name: /^Gold Marketing Bundle \(12/ }).click();
  });
  await opened("edit-plan", `${project}/plans`, () => press("Edit"));
  await opened("brief-status", `${project}/briefs`, () => press("Status"));
  await opened("brief-fill", `${project}/briefs`, () => press("Copy from cover brief"));
  await opened("handoff-edit-client", `${project}/handoff`, () => press("Edit"));
  await opened("raise-concern", project, () => press("Raise a concern"));
  await opened("resolve-concern", project, () => press("Resolve"));
  await opened("rate-health", project, () => press("Rate"));
  await opened("agent-preview", project, () => press("Preview"));
  await opened("new-client", "/clients", () => press("New client"));
  await opened("discard", "/clients", async () => {
    await press("New client");
    await page.getByRole("dialog").getByLabel("Name").fill("Half typed");
    await page.keyboard.press("Escape");
    await page.getByRole("alertdialog").waitFor();
  });
  await opened("new-staff", "/staff", () => press("New staff member"));
  await opened("edit-staff", "/staff", () => page.getByRole("button", { name: /^Edit / }).first().click());
  await opened("deactivate", "/staff", () => page.getByRole("button", { name: /^Deactivate / }).first().click());

  const card = await post(`/projects/${book.id}/tasks`, {
    title: long,
    description: long,
    estimatedHours: 2.5,
    priority: "urgent",
    dueDate: "2020-01-01",
    deliverableId: toReview.id,
  });
  await capture(["task-board", `${project}/tasks`]);
  await capture(["task-card", `${project}/tasks/${card.id}`]);
  await opened("add-card", `${project}/tasks`, () => press("Add a task"));
  await opened("edit-card", `${project}/tasks/${card.id}`, () => press("Edit"));
  await opened("card-members", `${project}/tasks/${card.id}`, () =>
    page.getByRole("button", { name: "Add or remove members" }).click());

  // What someone limited to task work sees.
  await context.clearCookies();
  await page.setViewportSize(sizes.desktop);
  await visit("/login");
  await page.getByLabel("Email").fill("editor@example.com");
  await page.getByLabel("Password").fill("temporary-editor-pass");
  await page.waitForTimeout(11000);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/my-work");
  const work = await list("/my-work");
  const theirs = `/projects/${work.boards[0].id}/tasks`;
  await capture(["task-only-my-work", "/my-work"]);
  await capture(["task-only-board", theirs]);
  await capture(["task-only-card", `${theirs}/${work.tasks[0].id}`]);
} finally {
  await browser.close();
}

console.log(`--- screens: ${problems.length} problem(s)`);
for (const problem of problems) console.log(problem);
if (strict && problems.length) process.exitCode = 1;
