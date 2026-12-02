// Photographs every screen on a desktop and a phone, and checks each for sideways
// scrolling and serious accessibility faults. Run after the walk-through, which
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

  async function visit(path) {
    await page.goto(base + path);
    await page.waitForLoadState("networkidle");
  }

  const list = async (path) => (await context.request.get(`${base}/api${path}`)).json();

  // The signed-out screen first.
  const screens = [["sign-in", "/login"]];
  async function capture([name, path]) {
    for (const [size, viewport] of Object.entries(sizes)) {
      await page.setViewportSize(viewport);
      await visit(path);
      mkdirSync(`${folder}/screens/${size}`, { recursive: true });
      await page.screenshot({ path: `${folder}/screens/${size}/${name}.png`, fullPage: true });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      if (overflow > 1) problems.push(`${name} (${size}): scrolls sideways by ${overflow}px`);
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      for (const v of violations.filter((v) => ["serious", "critical"].includes(v.impact))) {
        problems.push(`${name} (${size}): ${v.id}, ${v.nodes.length} element(s): ${v.nodes[0].target}`);
      }
    }
  }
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
    ["projects-board", "/projects?view=board", "optional"],
    ["deliverables-board", "/deliverables", "optional"],
    ["brief-answers", `/projects/${book.id}/briefs/cover_design`, "optional"],
  ];
  for (const [name, path, optional] of signedIn) {
    if (optional) {
      const response = await page.goto(base + path);
      if (response.status() === 404) continue;
    }
    await capture([name, path]);
  }
} finally {
  await browser.close();
}

console.log(`--- screens: ${problems.length} problem(s)`);
for (const problem of problems) console.log(problem);
if (strict && problems.length) process.exitCode = 1;
