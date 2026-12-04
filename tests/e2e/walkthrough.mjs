// Browser walk-through of the whole CRM, run by run.mjs against a throwaway database.
// Usage: node walkthrough.mjs <base url> <screenshot folder> [browser channel]
import { chromium } from "playwright-core";

const base = process.argv[2];
const shots = process.argv[3];
const admin = { email: "admin@example.com", password: "temporary-admin-pass" };
const pm = { email: "newpm@example.com", password: "temporary-pm-password" };
const worker = { email: "editor@example.com", password: "temporary-editor-pass" };
let failures = 0;

// Dates are worked out from today, so the walk-through does not expire.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The date a number of days from today, as the date inputs want it. */
const iso = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
/** The same date as the screens write it. */
const shown = (offset) => {
  const [y, m, d] = iso(offset).split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};
const PAST = -12;
const LATER = 44;
const V1_DUE = 39;
const V2_DUE = 61;
const SENT_DUE = 70;
const REDO_DUE = 80;
const V3_DUE = 89;
const check = (name, ok, extra = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? ` (${extra})` : ""}`);
};

const browser = await chromium.launch({ channel: process.argv[4] ?? "msedge" });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(15000);
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(e.message));
page.on("console", (m) => {
  // The walk-through submits one invalid form on purpose, which logs a 400.
  if (m.type() === "error" && !/status of (400|401|403|404)/.test(m.text())) pageErrors.push(m.text());
});

async function signIn(user) {
  await page.goto(`${base}/login`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
/** The side menu, as opposed to links of the same name within a page. */
const menu = page.getByRole("navigation", { name: "Main" });
const go = (name) => menu.getByRole("link", { name, exact: true }).click();
/** Closes a form that has been typed into, which asks before throwing it away. */
async function discard(form) {
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await form.waitFor({ state: "hidden" });
}
/** Picks how the client told us, which is a row of choices rather than a list. */
const told = (scope, channel) => scope.getByRole("radio", { name: channel, exact: true }).click();
/** The row of a list that mentions all of these. */
const rowWith = (scope, ...texts) =>
  texts.reduce((found, text) => found.filter({ hasText: text }), scope.getByRole("listitem"));
/** Does something that saves, and waits for the server's answer before going on. */
async function saving(action) {
  const answered = page.waitForResponse((r) => r.request().method() === "PATCH");
  await action();
  const response = await answered;
  if (!response.ok()) throw new Error(`Save refused: ${response.status()} ${response.url()}`);
}
async function choose(scope, label, option) {
  await scope.getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

try {
  await page.goto(`${base}/projects`);
  check("signed-out visitor is sent to sign-in", page.url().endsWith("/login"), page.url());
  for (const path of ["/api/projects", "/api/leads", "/api/staff"]) {
    const r = await context.request.get(base + path);
    check(`signed-out ${path} is refused`, r.status() === 401, r.status());
  }

  await signIn({ email: admin.email, password: "definitely-wrong-pass" });
  await page.getByRole("alert").filter({ hasText: "Sign-in failed" }).waitFor();
  check("wrong password shows an error", true);

  await signIn(admin);
  await page.waitForURL("**/my-work");
  await page.getByText("No active projects are assigned to you.").waitFor();
  await go("Projects");
  await page.getByRole("link", { name: "Northbound" }).waitFor();
  check("sign-in lands on My work, and all projects are one click away", true);

  await go("Staff");
  await page.getByRole("button", { name: "New staff member" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Nadia PM");
  await dialog.getByLabel("Email").fill(pm.email);
  await choose(dialog, "Role", "Project Manager - (Sales)");
  await dialog.getByLabel(/Temporary password/).fill(pm.password);
  await dialog.getByRole("button", { name: "Add staff member" }).click();
  await dialog.waitFor({ state: "hidden" });
  const staffList = page.getByRole("list", { name: "Staff" });
  await rowWith(staffList, pm.email, "Active").waitFor();
  check("admin adds a staff member", true);
  await staffList.getByRole("button", { name: "Deactivate Nadia PM" }).click();
  const confirmOff = page.getByRole("alertdialog", { name: "Deactivate Nadia PM?" });
  await confirmOff.getByRole("button", { name: "Go back" }).click();
  await confirmOff.waitFor({ state: "hidden" });
  check("deactivating someone asks first", (await rowWith(staffList, pm.email, "Active").count()) === 1);

  async function addPerson(name, email, role, more = async () => {}) {
    await page.getByRole("button", { name: "New staff member" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("Email").fill(email);
    await choose(dialog, "Role", role);
    await more(dialog);
    await dialog.getByLabel(/Temporary password/).fill(worker.password);
    await dialog.getByRole("button", { name: "Add staff member" }).click();
    await dialog.waitFor({ state: "hidden" });
  }
  await addPerson("Wren Head", "head@example.com", "Writing Head");
  await addPerson("Eli Editor", worker.email, "Employee", async (form) => {
    await choose(form, "Department", "Editing");
    await choose(form, "Reports to", "Wren Head");
  });
  await rowWith(staffList, worker.email, "Employee", "Editing", "Reports to Wren Head").waitFor();
  check("an employee is added to a department under its head", true);
  await staffList.getByRole("button", { name: "Edit Eli Editor" }).click();
  dialog = page.getByRole("dialog");
  await choose(dialog, "Department", "Writing");
  await saving(() => dialog.getByRole("button", { name: "Save changes" }).click());
  await rowWith(staffList, worker.email, "Writing", "Reports to Wren Head").waitFor();
  check("a department can be changed, keeping a head who still covers it", true);

  await go("Leads");
  await page.getByRole("button", { name: "New lead" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Walkthrough Client");
  await dialog.getByLabel("Email").fill("walk@example.com");
  await dialog.getByLabel(/Has already paid/).check();
  await dialog.getByRole("button", { name: "Add lead" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("link", { name: "Walkthrough Client" }).waitFor();
  check("a paid lead is added and listed", true);

  await go("Projects");
  await page.getByRole("button", { name: "New project" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "The client is not listed" }).click();
  await dialog.getByLabel("Their name").fill("Added On The Way");
  await dialog.getByRole("button", { name: "Add as paid" }).click();
  await dialog.getByLabel("Lead (client)", { exact: true }).filter({ hasText: "Added On The Way" }).waitFor();
  check("a missing client can be added without leaving the new project", true);
  await choose(dialog, "Lead (client)", "Walkthrough Client");
  await dialog.getByLabel("Book title").fill("Walkthrough Book");
  await choose(dialog, "Project Manager", "Nadia PM");
  await dialog.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
  await page.getByRole("heading", { name: "Walkthrough Book" }).waitFor();
  await dialog.waitFor({ state: "hidden" });
  check("a new project with a PM opens as soon as it is created", true);
  const setup = page.getByRole("region", { name: "Setting up this book" });
  check("a new project lists what to record first",
    (await setup.getByRole("listitem").count()) === 4);

  await page.getByRole("button", { name: "Edit project" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project Manager").filter({ hasText: "Nadia PM" }).waitFor();
  await choose(dialog, "Stage", "Production");
  await dialog.getByLabel("Genre").fill("Fantasy");
  await dialog.getByLabel("Package name").fill("Standard eBook");
  await dialog.getByRole("note").filter({ hasText: /Never type passwords/ }).waitFor();
  check("edit forms warn against passwords and ID details", true);
  await choose(dialog, "Revision rule", "A set number");
  await dialog.getByLabel("Revision rounds included").fill("2");
  await dialog.getByLabel("Platforms included").fill("Amazon KDP");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });
  const packageCard = page.getByRole("region", { name: "Package" });
  await packageCard.getByText("Amazon KDP").waitFor();
  check("package inclusions are shown, with unfilled ones not confirmed",
    (await packageCard.getByRole("definition").allInnerTexts()).join("|") ===
      "Standard eBook|2|Amazon KDP|Not confirmed");
  const timeline = page.getByRole("region", { name: "Timeline" });
  await timeline.getByText(/Stage changed from Onboarding to Production/).waitFor();
  await page.getByRole("button", { name: "Edit project" }).click();
  dialog = page.getByRole("dialog");
  await choose(dialog, "Revision rule", "Unlimited");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });
  await packageCard.getByRole("definition").filter({ hasText: "Unlimited" }).waitFor();
  check("revisions can be set to unlimited", true);

  const bookUrl = page.url();
  await page.getByRole("button", { name: "Edit project" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Description").fill("An internal note about the shape of this book.");
  await dialog.getByLabel("Tags").fill("Walkthrough, Priority, walkthrough");
  await dialog.getByRole("radio", { name: "Feather", exact: true }).click();
  await dialog.getByRole("radio", { name: "Teal", exact: true }).click();
  await choose(dialog, "Account Manager", "Test Admin");
  await dialog.getByRole("checkbox", { name: "Nadia PM" }).click();
  await dialog.getByLabel("Start date").fill(iso(1));
  await dialog.getByLabel("End date").fill(iso(LATER));
  await dialog.getByLabel("Estimated hours").fill("120.5");
  await dialog.getByLabel("Budget (US dollars)").fill("4,500");
  await saving(() => dialog.getByRole("button", { name: "Save changes" }).click());
  await dialog.waitFor({ state: "hidden" });
  const details = page.getByRole("region", { name: "Project details" });
  await details.getByText("$4,500.00").waitFor();
  check("project details show the dates, hours, budget, lead and tags once each",
    (await details.getByRole("definition").allInnerTexts()).join("|").replace(/\s+/g, " ") ===
      `${shown(1)}|${shown(LATER)}|120.5|$4,500.00|Test Admin|Walkthrough Priority`,
    (await details.getByRole("definition").allInnerTexts()).join("|"));
  await page.getByText("Also managing the account").waitFor();
  await timeline.getByText(/Additional AMs changed from none to Nadia PM/).waitFor();
  check("a second account manager is added and recorded",
    (await timeline.getByText(/An internal note about the shape/).count()) === 0);
  const bookStatus = await (await context.request.get(
    `${base}/api/projects/${bookUrl.split("/").pop()}/status`)).text();
  check("status API leaves out the budget, description and tags",
    !/450000|internal note about|Priority/.test(bookStatus));
  await page.goto(`${base}/projects?tag=priority`);
  await page.getByText(/^1 of \d+ projects?$/).waitFor();
  check("the project list filters by tag",
    (await page.getByRole("link", { name: "Walkthrough Book" }).count()) === 1);
  await page.goto(bookUrl);
  await page.getByRole("heading", { name: "Walkthrough Book" }).waitFor();
  await page.reload();
  check("project edit is saved and shown on the timeline",
    (await page.getByRole("definition").filter({ hasText: "Fantasy" }).count()) === 1);
  await page.waitForLoadState("networkidle");

  const deliverables = page.getByRole("region", { name: "Deliverables" });
  const safe = page.getByRole("region", { name: "Safe to tell the client" });
  await page.getByRole("button", { name: "Add deliverable" }).click();
  dialog = page.getByRole("dialog");
  await choose(dialog, "Type", "Cover");
  await dialog.getByRole("button", { name: "Add deliverable" }).click();
  await dialog.getByRole("alert").filter({ hasText: /waiting on/i }).waitFor();
  check("deliverable needs to say who we wait on", true);
  await choose(dialog, "Waiting on", "Team");
  await dialog.getByLabel(/Due date/).fill(iso(PAST));
  await dialog.getByRole("button", { name: "Add deliverable" }).click();
  await dialog.waitFor({ state: "hidden" });
  await rowWith(deliverables, "Cover v1", shown(PAST), "Overdue").waitFor();
  check("past due date shows as overdue", true);
  check("the setup list goes once there is a deliverable", (await setup.count()) === 0);

  await deliverables.getByRole("button", { name: "Edit" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Due date/).fill(iso(LATER));
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });
  await timeline.getByText(`Cover v1: Due date changed from ${shown(PAST)} to ${shown(LATER)}`).waitFor();
  await rowWith(deliverables, shown(LATER)).waitFor();
  check("changed due date shows old and new, and is no longer overdue",
    (await deliverables.getByText("Overdue").count()) === 0);

  for (const [type, name] of [["Other", "Copyright registration"], ["Illustrations", "Chapter art"]]) {
    await page.getByRole("button", { name: "Add deliverable" }).click();
    dialog = page.getByRole("dialog");
    await choose(dialog, "Type", type);
    await dialog.getByLabel(/^Name \(may be told/).fill(name);
    await choose(dialog, "Waiting on", "Nobody");
    await dialog.getByRole("button", { name: "Add deliverable" }).click();
    await dialog.waitFor({ state: "hidden" });
  }
  await deliverables.getByRole("link", { name: "Copyright registration v1", exact: true }).waitFor();
  await deliverables.getByRole("link", { name: "Illustrations: Chapter art v1", exact: true }).waitFor();
  check("named deliverables of new and other types are listed", true);
  const coverRow = deliverables
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: "Cover v1", exact: true }) });

  const bottleneck = page.getByRole("region", { name: "Current bottleneck" });
  await coverRow.getByRole("button", { name: "Edit" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Client next step/).fill("We will send the concept");
  await dialog.getByLabel(/Internal next step/).fill("PRIVATE designer is behind");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });
  await bottleneck.getByText("PRIVATE designer is behind").waitFor();
  const card = await bottleneck.innerText();
  check("bottleneck shows owner, dates and both next steps",
    /Cover v1/.test(card) && /Team: Nadia PM/.test(card) && /since \d+ \w{3} \d{4}/.test(card) &&
    card.includes(shown(LATER)) && /We will send the concept/.test(card), card.replace(/\s+/g, " "));
  const walkId = page.url().split("/").pop();
  const walkStatus = await (await context.request.get(`${base}/api/projects/${walkId}/status`)).text();
  check("internal next step is not in project status",
    walkStatus.includes("We will send the concept") && !walkStatus.includes("PRIVATE"));

  await coverRow.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Archive/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Archive", exact: true }).click();
  await bottleneck.getByText("No deliverable is waiting on anyone.").waitFor();
  check("archived deliverable leaves the bottleneck", true);
  await deliverables.getByText("Archived (1)").click();
  await deliverables.getByRole("button", { name: "Restore" }).click();
  await bottleneck.getByText("Cover v1").waitFor();
  check("archived deliverable can be restored", true);

  const tasks = page.getByRole("region", { name: "Tasks" });
  check("the task and interaction forms stay out of the way until asked for",
    !(await tasks.getByLabel("Task name *").isVisible()) &&
    !(await timeline.getByLabel("Summary").isVisible()));
  await tasks.getByRole("button", { name: "Add a task" }).click();
  await choose(tasks, "Owner", "Nadia PM");
  await tasks.getByLabel("Task name *").fill("Chase the designer");
  await tasks.getByLabel("Estimated hours *").fill("1.5");
  await choose(tasks, "Priority *", "High");
  await tasks.getByLabel("End date").fill(iso(0));
  await tasks.getByRole("button", { name: "Add task" }).click();
  await rowWith(tasks, "Chase the designer", "Nadia PM", "To Do", "High priority").waitFor();
  check("a task card is added with its owner, stage and priority", true);

  await timeline.getByRole("button", { name: "Log an interaction" }).click();
  await timeline.getByLabel("Summary").fill("Secret internal remark");
  await timeline.getByRole("button", { name: "Add to timeline" }).click();
  await timeline.getByRole("listitem").filter({ hasText: "Secret internal remark" }).waitFor();
  check("logged entry is internal by default",
    (await safe.getByText("Secret internal remark").count()) === 0 &&
    (await timeline.getByLabel("Summary").inputValue()) === "");

  await timeline.getByLabel("Summary").fill("Your cover arrives Friday");
  await timeline.getByLabel("Safe to tell the client").click();
  await timeline.getByRole("button", { name: "Add to timeline" }).click();
  await safe.getByText("Your cover arrives Friday").waitFor();
  check("client-safe entry is offered to tell the client", true);

  await timeline.getByRole("listitem").filter({ hasText: "Your cover arrives Friday" })
    .getByRole("button", { name: "Correct" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Corrected summary").fill("Date was shared by mistake");
  await dialog.getByRole("button", { name: "Save correction" }).click();
  await dialog.waitFor({ state: "hidden" });
  await safe.getByText("No client-safe entries.").waitFor();
  check("correcting an entry withdraws it from the client-safe list",
    (await timeline.getByText("Your cover arrives Friday").count()) === 1);
  await page.screenshot({ path: `${shots}/project.png`, fullPage: true });

  async function openSample(title) {
    await page.goto(`${base}/projects`);
    await page.getByRole("link", { name: title }).click();
    await page.getByRole("heading", { name: title }).waitFor();
  }
  await openSample("The Salt Road");
  await rowWith(deliverables, /Cover v1.*In progress.*Team.*8 Dec 2026/).waitFor();
  check("sample A answers when the cover is due", true);
  await openSample("Quiet Orchard");
  await rowWith(deliverables, /Cover v2.*With client.*Client.*25 Nov 2026.*Overdue/).waitFor();
  check("sample B shows we are waiting on the client", true);
  await openSample("Northbound");
  await rowWith(deliverables, /Editorial review v1.*20 Nov 2026.*Overdue.*PM confirms a new date/).waitFor();
  // Make the admin its AM, so that it appears in their My work.
  await page.getByRole("button", { name: "Edit project" }).click();
  dialog = page.getByRole("dialog");
  await choose(dialog, "Account Manager", "Test Admin");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });
  await safe.getByText("Client complained that the review is late.").waitFor();
  check("sample C shows it is late and hides the internal note",
    (await safe.getByText(/Editor unavailable/).count()) === 0 &&
    (await timeline.getByText(/Editor unavailable/).count()) === 1);
  await page.screenshot({ path: `${shots}/northbound.png`, fullPage: true });

  const projectId = page.url().split("/").pop();
  const status = await (await context.request.get(`${base}/api/projects/${projectId}/status`)).text();
  check("status API leaves out internal entries",
    status.includes("Client complained") && !status.includes("Editor unavailable"));
  const edit = await context.request.delete(`${base}/api/projects/${projectId}/timeline`, { headers: { origin: base } });
  check("timeline cannot be deleted through the API", edit.status() === 405, edit.status());

  await go("My work");
  const attention = page.getByRole("region", { name: "Needs you" });
  await rowWith(attention, "Editorial review v1", "Northbound", "Overdue").waitFor();
  check("My work updates when I take on a project", true);

  await go("Projects");
  const search = page.getByLabel("Search books and clients");
  await search.fill("orchard");
  await page.getByRole("link", { name: "Northbound" }).waitFor({ state: "detached" });
  await page.waitForURL("**/projects?q=orchard");
  await page.reload();
  await page.waitForLoadState("networkidle");
  check("a project search narrows the list and survives a reload",
    (await search.inputValue()) === "orchard" &&
    (await page.getByRole("link", { name: "Quiet Orchard" }).count()) === 1 &&
    (await page.getByRole("link", { name: "Northbound" }).count()) === 0);
  await search.fill("no such book");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("link", { name: "Northbound" }).waitFor();
  check("a search with no match offers a way back", true);

  await page.getByRole("link", { name: "My projects" }).click();
  await page.waitForURL("**/projects?view=mine");
  await page.getByRole("link", { name: "Northbound" }).waitFor();
  await page.getByRole("link", { name: "Quiet Orchard" }).waitFor({ state: "detached" });
  check("My projects filter shows only mine", true);
  await page.getByRole("link", { name: "All projects" }).click();
  await page.getByRole("link", { name: "Quiet Orchard" }).waitFor();
  check("All projects shows everything again", true);

  // ---- One project entered end to end: plans, briefs, book details, handoff ----
  await go("Leads");
  await page.getByLabel("Search leads").fill("walkthrough");
  await rowWith(page.getByRole("main"), "Walkthrough Client", "1 project").waitFor();
  await page.getByRole("link", { name: "Walkthrough Client" }).click();
  await page.getByRole("heading", { name: "Walkthrough Client" }).waitFor();
  await page.getByRole("button", { name: "Edit lead" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Phone").fill("+1 555 0100");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("region", { name: "Contact" }).getByText("+1 555 0100").waitFor();
  check("a client is read first, and edited when asked", true);
  await page.getByRole("button", { name: "New project" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Book title").fill("End To End Book");
  await dialog.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
  await page.getByRole("heading", { name: "End To End Book" }).waitFor();
  await dialog.waitFor({ state: "hidden" });
  await packageCard.getByText(/No plan recorded/).waitFor();
  check("a project can be started from its client, already theirs",
    (await page.getByRole("link", { name: "Walkthrough Client" }).count()) === 1);
  const tabs = page.getByRole("navigation", { name: "Project" });
  const endId = page.url().split("/").pop();

  await tabs.getByRole("link", { name: "Plans" }).click();
  await page.waitForURL("**/plans");
  await page.waitForLoadState("networkidle");
  async function addPlan(planName, fill) {
    await page.getByRole("button", { name: "Add purchased plan" }).click();
    dialog = page.getByRole("dialog");
    await choose(dialog, "Plan", planName);
    await fill(dialog);
  }
  const submitPlan = async () => {
    await dialog.getByRole("button", { name: "Add to project" }).click();
  };
  const silverName = "Silver Marketing Bundle (6 months)";
  await addPlan(silverName, async (d) => {
    await d.getByLabel(/Agreed price/).fill("4,500");
    await d.getByLabel("Start date").fill("2026-12-01");
  });
  await submitPlan();
  await dialog.waitFor({ state: "hidden" });
  const silver = page.getByRole("article", { name: silverName });
  await silver.getByText("$4,500.00", { exact: true }).waitFor();
  await silver.getByText("1 Dec 2026 to 1 Jun 2027").waitFor();
  check("a plan is added with its agreed price and term", true);

  await addPlan("Global Publishing Plan", async (d) => choose(d, "Included at no charge with", silverName));
  check("an included plan asks for no price", (await dialog.getByLabel(/Agreed price/).count()) === 0);
  await submitPlan();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("article", { name: "Global Publishing Plan" })
    .getByText(`No charge, included with ${silverName}`).waitFor();
  check("publishing is included with the bundle at no charge", true);

  await addPlan("Gold Marketing Bundle (12 months)", async (d) =>
    d.getByRole("note", { name: "Staff only" }).getByText(/guaranteed Amazon Best Seller tag/).waitFor());
  check("the Gold bundle shows its staff-only caution before it is added", true);
  await page.keyboard.press("Escape");
  const asked = page.getByRole("alertdialog", { name: "Discard what you entered?" });
  await asked.getByRole("button", { name: "Keep editing" }).click();
  await asked.waitFor({ state: "hidden" });
  check("closing a form after choosing something asks first, and keeps it",
    (await dialog.getByLabel("Plan", { exact: true }).innerText()).includes("Gold"));
  await discard(dialog);

  await addPlan("Kickstarter Publishing Plan", async (d) => d.getByLabel(/Agreed price/).fill("about 600"));
  await submitPlan();
  await dialog.getByRole("alert").filter({ hasText: /not an amount/ }).waitFor();
  check("a price that is not an amount is refused", true);
  await discard(dialog);
  await page.screenshot({ path: `${shots}/plans.png`, fullPage: true });

  await tabs.getByRole("link", { name: "Overview" }).click();
  await packageCard.getByText("Global Publishing Plan", { exact: true }).waitFor();
  const packageText = await packageCard.innerText();
  check("the Package card comes from purchased plans, without prices",
    packageText.includes(silverName) && /Unlimited/.test(packageText) &&
    /Apple Books/.test(packageText) && !packageText.includes("$"), packageText.replace(/\s+/g, " ").slice(0, 220));
  await page.screenshot({ path: `${shots}/overview.png` });
  const endStatus = await (await context.request.get(`${base}/api/projects/${endId}/status`)).text();
  check("project status carries the plans but no price or staff caution",
    endStatus.includes("Global Publishing Plan") && !/450000|agreedPrice|listPrice|Best Seller tag/.test(endStatus));
  await page.getByRole("button", { name: "Edit project" }).click();
  dialog = page.getByRole("dialog");
  check("hand-entry package fields are gone once a plan exists",
    (await dialog.getByLabel("Package name").count()) === 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  await tabs.getByRole("link", { name: "Briefs & book" }).click();
  await page.waitForURL("**/briefs");
  await page.waitForLoadState("networkidle");
  const briefRow = (name) => page.getByRole("listitem", { name, exact: true });
  const coverBrief = briefRow("Book Cover Design Brief");
  await coverBrief.getByText("Not sent").waitFor();
  await coverBrief.getByRole("button", { name: "Mark as sent" }).click();
  dialog = page.getByRole("dialog");
  check("the suggested step opens with its status already chosen",
    (await dialog.getByLabel("Brief status", { exact: true }).innerText()).trim() === "Sent");
  await dialog.getByRole("button", { name: "Save status" }).click();
  await dialog.waitFor({ state: "hidden" });
  await coverBrief.getByText("Sent", { exact: true }).waitFor();
  await coverBrief.getByText(shown(0)).waitFor();
  check("a plan's briefs are tracked, and sending one dates it", true);
  await coverBrief.getByRole("button", { name: "Mark as submitted" }).waitFor();
  const untracked = briefRow("Illustrations Brief");
  await untracked.getByText("Not tracked").waitFor();
  check("a brief no plan asks for suggests no step",
    (await untracked.getByRole("button", { name: /^Mark as/ }).count()) === 0);
  async function setBrief(status) {
    await coverBrief.getByRole("button", { name: "Status", exact: true }).click();
    dialog = page.getByRole("dialog");
    await choose(dialog, "Brief status", status);
    await dialog.getByRole("button", { name: "Save status" }).click();
  }
  await setBrief("Accepted");
  await dialog.getByRole("alert").filter({ hasText: /Cannot accept yet/ }).waitFor();
  check("a brief cannot be accepted without its required answers", true);
  await discard(dialog);

  await coverBrief.getByRole("link", { name: "Answers", exact: true }).click();
  await page.waitForURL("**/briefs/cover_design");
  await page.waitForLoadState("networkidle");
  const main = page.getByRole("main");
  const progress = page.getByRole("region", { name: "Progress" });
  await progress.getByText("0 of 13 answered").waitFor();
  await progress.getByRole("button", { name: "Cover concept to follow" }).click();
  check("a missing answer can be jumped to",
    await main.getByLabel("Cover concept to follow *").evaluate((el) => el === document.activeElement));
  await main.getByLabel("Name of the author *").fill("A. Author");
  await main.getByLabel("Email address *").fill("author@example.com");
  await choose(main, "Fiction or non-fiction *", "Fiction");
  await main.getByLabel("Has an ISBN, or needs one? *").fill("Needs one");
  await main.getByRole("checkbox", { name: "6 × 9 in" }).click();
  await main.getByLabel("Cover concept to follow *").fill("A lantern at dusk");
  await main.getByLabel("What the book is about *").fill("A journey");
  await main.getByLabel("Keywords (7, one per line) *").fill("lantern, forest");
  await choose(main, "Cover style *", "Collage");
  await progress.getByText("9 of 13 answered").waitFor();
  await progress.getByText("Everything needed to accept it is answered.").waitFor();
  check("progress follows the answers as they are typed", true);
  let warned = "";
  page.once("dialog", (d) => { warned = d.message(); d.dismiss(); });
  await tabs.getByRole("link", { name: "Briefs & book" }).click();
  check("leaving unsaved answers asks first, and stays",
    warned !== "" && page.url().endsWith("/briefs/cover_design"), warned);
  await main.getByRole("button", { name: "Save answers" }).click();
  await main.getByRole("status").filter({ hasText: "Answers saved" }).waitFor();
  await page.screenshot({ path: `${shots}/brief-answers.png`, fullPage: true });
  await tabs.getByRole("link", { name: "Briefs & book" }).click();
  await page.waitForURL("**/briefs");
  await coverBrief.getByText("9 of 13 answered").waitFor();
  await setBrief("Accepted");
  await dialog.waitFor({ state: "hidden" });
  await coverBrief.getByText("Accepted", { exact: true }).waitFor();
  check("answers are saved and the brief is accepted", true);
  await briefRow("Formatting and Publishing Brief")
    .getByRole("link", { name: "Answers", exact: true }).click();
  await page.waitForURL("**/briefs/formatting_publishing");
  await main.getByText(/Do not copy any of those/).waitFor();
  check("the formatting brief has no password, birth date or address field",
    (await main.getByLabel(/password|birth|address line|postal/i).count()) === 0);
  await tabs.getByRole("link", { name: "Briefs & book" }).click();
  await page.waitForURL("**/briefs");

  const book = page.getByRole("region", { name: "Book details" });
  await book.getByLabel("Subtitle").fill("typed but not saved");
  await coverBrief.getByRole("button", { name: "Fill details" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("region", { name: "Will be filled" }).getByText("A. Author").waitFor();
  await dialog.getByRole("button", { name: "Fill 4 empty fields" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => [...document.querySelectorAll("input")].some((i) => i.value === "A. Author"));
  check("a brief fills the empty book details without losing unsaved typing",
    (await book.getByLabel("Author or pen name").inputValue()) === "A. Author" &&
    (await book.getByRole("checkbox", { name: "6 × 9 in" }).isChecked()) &&
    (await book.getByLabel("Subtitle").inputValue()) === "typed but not saved");
  check("the details just filled are pointed out",
    (await book.getByText("Filled from the brief", { exact: true }).count()) === 4);
  await coverBrief.getByRole("button", { name: "Fill details" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByText(/Nothing: no empty detail/).waitFor();
  check("filling again has nothing left to do", await dialog.getByRole("button", { name: "Fill 0 empty fields" }).isDisabled());
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  warned = "";
  page.once("dialog", (d) => { warned = d.message(); d.dismiss(); });
  await go("Leads");
  check("leaving unsaved book details asks first, and stays",
    warned !== "" && page.url().endsWith("/briefs"), warned);
  await book.getByLabel("Subtitle").fill("A Subtitle");
  await book.getByRole("checkbox", { name: "Hardcover", exact: true }).click();
  await book.getByRole("checkbox", { name: "Amazon KDP" }).click();
  await book.getByLabel("eBook price in dollars").fill("4.99");
  await book.getByRole("button", { name: "Save book details" }).click();
  await book.getByRole("status").filter({ hasText: "Book details saved" }).waitFor();
  await page.reload();
  await page.waitForLoadState("networkidle");
  check("book details survive a reload",
    (await book.getByLabel("Subtitle").inputValue()) === "A Subtitle" &&
    (await book.getByRole("checkbox", { name: "Hardcover", exact: true }).isChecked()) &&
    (await book.getByLabel("eBook price in dollars").inputValue()) === "4.99");
  await page.screenshot({ path: `${shots}/briefs.png`, fullPage: true });

  await tabs.getByRole("link", { name: "Handoff" }).click();
  await page.waitForURL("**/handoff");
  await page.waitForLoadState("networkidle");
  const eleven = page.getByRole("list", { name: "Handoff fields" });
  /** A line of the checklist, found by the label it starts with. */
  const line = (pattern) => eleven.getByRole("listitem").filter({ hasText: pattern });
  const confirmButton = page.getByRole("button", { name: "Confirm handoff" });
  check("an incomplete handoff cannot be confirmed",
    (await confirmButton.isDisabled()) && (await eleven.getByRole("listitem").count()) === 11);
  await line(/^Genre/).getByRole("button", { name: "Edit" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Genre").fill("Fantasy");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });
  await line(/^Preferred Communication/).getByRole("button", { name: "Edit" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Preferred channel").fill("Email");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });

  const sales = page.getByRole("region", { name: "From front sales" });
  await line(/^Client Expectations/).getByRole("button", { name: "Add below: Client Expectations" }).click();
  check("a missing sales field takes you to its question",
    await sales.getByLabel("Client expectations").evaluate((el) => el === document.activeElement));
  await choose(sales, "Manuscript status", "Complete, not edited");
  await sales.getByLabel("Word count").fill("48000");
  await sales.getByLabel("Client expectations").fill("Published before March");
  await sales.getByRole("checkbox", { name: "No promises were made" }).click();
  await sales.getByLabel(/Potential future requirements \(one/).fill("A second book");
  await sales.getByLabel(/Welcome call time/).fill("2026-12-03T18:00");
  await sales.getByRole("button", { name: "Save handoff" }).click();
  await sales.getByRole("status").filter({ hasText: "Handoff saved" }).waitFor();
  await page.getByText("All 11 fields are answered.").waitFor();
  check("the handoff checklist fills in from every screen",
    (await line(/^Package Purchased.*Silver.*Global/).count()) === 1 &&
    (await line(/^Cover Form.*Accepted/).count()) === 1 &&
    (await line(/^Promises Made.*None/).count()) === 1);
  await confirmButton.click();
  await page.getByText(/Confirmed by Test Admin on/).waitFor();
  check("a complete handoff is confirmed", true);
  await sales.getByText(/Saving a change here means it has to be confirmed again/).waitFor();
  check("a confirmed handoff says that saving a change reopens it", true);
  await page.screenshot({ path: `${shots}/handoff.png`, fullPage: true });
  await page.reload();
  await page.waitForLoadState("networkidle");
  check("the welcome call time is shown again as entered",
    (await sales.getByLabel(/Welcome call time/).inputValue()) === "2026-12-03T18:00");
  await sales.getByRole("checkbox", { name: "No promises were made" }).click();
  await sales.getByLabel(/Promises made during the sale/).fill("Cover concept within 7 days");
  await sales.getByRole("button", { name: "Save handoff" }).click();
  await confirmButton.waitFor();
  await line(/^Promises Made.*Cover concept within 7 days/).waitFor();
  check("changing a confirmed handoff reopens it", await confirmButton.isEnabled());

  // ---- Client health, the hold on offering services, and the voice agent's view ----
  const cleared = page.getByRole("region", { name: "Promises a voice agent may repeat" });
  const promise = cleared.getByRole("checkbox", { name: "Cover concept within 7 days" });
  await promise.click();
  await saving(() => cleared.getByRole("button", { name: "Save cleared promises" }).click());
  await page.reload();
  await page.waitForLoadState("networkidle");
  check("a sale promise is cleared for a voice agent, and stays cleared", await promise.isChecked());

  await tabs.getByRole("link", { name: "Overview" }).click();
  const health = page.getByRole("region", { name: "Client health" });
  await health.getByText("Health: not rated").waitFor();
  check("a book nobody has rated is not shown as healthy", true);
  await health.getByRole("button", { name: "Raise a concern" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("What is the concern?").fill("Unhappy about the dates");
  await told(dialog, "Major");
  await choose(dialog, "Who deals with it", "Test Admin");
  await dialog.getByRole("button", { name: "Raise concern" }).click();
  await dialog.waitFor({ state: "hidden" });
  await health.getByText("Health: red").waitFor();
  const onHold = page.getByRole("note").filter({ hasText: "Do not offer Walkthrough Client extra services" });
  await onHold.waitFor();
  check("a major concern turns the book red and puts offering services on hold", true);
  await page.screenshot({ path: `${shots}/health.png`, fullPage: true });

  await page.getByRole("region", { name: "Voice agent" }).getByRole("button", { name: "Preview" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByText("Cover concept within 7 days").waitFor();
  const heard = await dialog.innerText();
  check("the voice agent preview asks for a person, and has no concern or price in it",
    heard.includes("hand the call to a person") && !heard.includes("Unhappy about the dates") && !heard.includes("$"));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  await tabs.getByRole("link", { name: "Plans" }).click();
  await page.waitForURL("**/plans");
  await onHold.waitFor();
  await addPlan("Kickstarter Publishing Plan", async () => {});
  await dialog.getByLabel("Why record this purchase now?").waitFor();
  const unexplained = await context.request.post(`${base}/api/projects/${endId}/plans`, {
    headers: { origin: base }, data: { planCode: "publishing_kickstarter" },
  });
  check("a purchase during the hold needs a written reason", unexplained.status() === 409, unexplained.status());
  await discard(dialog);

  await go("My work");
  await rowWith(page.getByRole("region", { name: "Needs you" }), "Unhappy about the dates", "Major concern").waitFor();
  check("a major concern is waiting for whoever deals with it", true);
  await go("Projects");
  await rowWith(page.getByRole("main"), "End To End Book", "Health: red").waitFor();
  check("the project list shows health", true);

  await page.goto(`${base}/projects/${endId}`);
  await page.waitForLoadState("networkidle");
  await health.getByRole("button", { name: "Resolve", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("How was it resolved?").fill("New dates agreed");
  await dialog.getByRole("button", { name: "Mark resolved" }).click();
  await dialog.waitFor({ state: "hidden" });
  await onHold.waitFor({ state: "detached" });
  await health.getByRole("button", { name: "Rate", exact: true }).click();
  dialog = page.getByRole("dialog");
  await told(dialog, "Green");
  await dialog.getByLabel("What is it based on?").fill("Happy again");
  await choose(dialog, "Checkpoint", "After the welcome call");
  await dialog.getByRole("button", { name: "Record rating" }).click();
  await dialog.waitFor({ state: "hidden" });
  await health.getByText("Health: green").waitFor();
  check("resolving the concern lifts the hold, and the book can be rated", true);

  // ---- Version history ----
  await tabs.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Add deliverable" }).click();
  dialog = page.getByRole("dialog");
  await choose(dialog, "Type", "Cover");
  await choose(dialog, "Waiting on", "Client");
  await dialog.getByLabel("Due date").fill(iso(V1_DUE));
  await dialog.getByRole("button", { name: "Add deliverable" }).click();
  await dialog.waitFor({ state: "hidden" });
  await deliverables.getByRole("link", { name: "Cover v1" }).click();
  await page.waitForURL("**/deliverables/**");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Start new version" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel(/What is changing/).fill("Bigger title");
  await dialog.getByLabel(/File link/).fill("javascript:alert(1)");
  await dialog.getByRole("button", { name: "Start version 2" }).click();
  await dialog.getByRole("alert").filter({ hasText: /web address/ }).waitFor();
  check("a file link that is not a web address is refused", true);
  await dialog.getByLabel(/File link/).fill("https://example.com/cover-v2");
  await dialog.getByLabel(/Due date/).fill(iso(V2_DUE));
  await dialog.getByRole("button", { name: "Start version 2" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: "Cover v2" }).waitFor();
  const second = page.getByRole("listitem", { name: "Version 2" });
  await second.getByText("Bigger title").waitFor();
  check("a new version is started, and the first is kept",
    (await page.getByRole("listitem", { name: "Version 1" }).count()) === 1 &&
    (await second.getByText("Current").count()) === 1 &&
    (await second.getByRole("link").getAttribute("rel")) === "noopener noreferrer");
  await page.screenshot({ path: `${shots}/versions.png`, fullPage: true });
  await tabs.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("region", { name: "Timeline" }).getByText(new RegExp(`Cover v2 started:.*${shown(V1_DUE)} to ${shown(V2_DUE)}`)).waitFor();
  check("the old due date stays on the timeline", true);

  // ---- Internal review ----
  await deliverables.getByRole("link", { name: "Cover v2" }).click();
  await page.waitForURL("**/deliverables/**");
  await page.waitForLoadState("networkidle");
  const deliverableUrl = page.url();
  const panel = page.getByRole("region", { name: "Review and approval" });
  await panel.getByRole("button", { name: "Submit for review" }).click();
  await panel.getByText("Awaiting internal review").waitFor();
  check("a version is submitted for review", true);
  await go("My work");
  await rowWith(attention, "End To End Book", "Awaiting internal review")
    .getByRole("link", { name: "Cover v2", exact: true }).click();
  await page.waitForURL("**/deliverables/**");
  await page.waitForLoadState("networkidle");
  check("My work leads to what is waiting for review", page.url() === deliverableUrl);

  await panel.getByRole("button", { name: "Approve" }).click();
  dialog = page.getByRole("dialog");
  check("no cover check is ticked in advance", (await dialog.getByRole("checkbox", { checked: true }).count()) === 0);
  check("the reviewer sees the version's note and file link beside the checks",
    (await dialog.getByText("Bigger title").count()) === 1 &&
    (await dialog.getByRole("link", { name: /cover-v2/ }).count()) === 1);
  await dialog.getByRole("button", { name: "Approve" }).click();
  await dialog.getByRole("alert").filter({ hasText: /give a reason/ }).waitFor();
  check("a cover cannot be approved with checks unmet and no reason", true);
  for (const label of ["The client’s instructions were followed", "The design fits the genre", "Spelling is correct",
    "Author and title information is accurate", "The design appears professionally publishable"]) {
    await dialog.getByRole("checkbox", { name: label }).click();
  }
  await dialog.getByText("5 of 6 passed").waitFor();
  await page.screenshot({ path: `${shots}/review-sheet.png` });
  await dialog.getByLabel(/Reason for approving with 1 not passed/).fill("PRIVATE eBook only");
  await dialog.getByRole("button", { name: "Approve" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.getByText("Approved, not yet sent").waitFor();
  const version2 = page.getByRole("listitem", { name: "Version 2" });
  await version2.getByText(/Approved without: Front and back covers are consistent. Reason: PRIVATE eBook only/).waitFor();
  check("approval with a reason is recorded, and the version is fixed",
    (await version2.getByRole("button", { name: "Edit note and link" }).count()) === 0);

  await panel.getByRole("button", { name: "Mark sent to client" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Client’s response due/).fill(iso(SENT_DUE));
  await dialog.getByLabel(/Client next step/).fill("Approve the cover or ask for changes");
  await dialog.getByRole("button", { name: "Mark as sent" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.getByText("Sent to the client", { exact: true }).waitFor();
  await page.getByRole("definition").filter({ hasText: "With client" }).waitFor();
  check("sending moves it to the client", (await page.getByRole("definition").filter({ hasText: shown(SENT_DUE) }).count()) === 1);
  const afterSend = await (await context.request.get(`${base}/api/projects/${endId}/status`)).text();
  check("review reasons are not in project status",
    afterSend.includes("Approve the cover or ask for changes") && !afterSend.includes("PRIVATE"));
  await page.screenshot({ path: `${shots}/review.png`, fullPage: true });

  async function openEdit() {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel(/Client next step/).waitFor();
  }
  async function closeDialog() {
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }
  await openEdit();
  check("with the client, status and waiting-on cannot be edited by hand",
    (await dialog.getByLabel("Status", { exact: true }).count()) === 0 &&
    (await dialog.getByLabel("Waiting on", { exact: true }).count()) === 0);
  await closeDialog();

  async function decide(trigger, fill, submit) {
    await panel.getByRole("button", { name: trigger, exact: true }).click();
    dialog = page.getByRole("dialog");
    await fill(dialog);
    await dialog.getByRole("button", { name: submit }).click();
  }
  const definition = (text) => page.getByRole("definition").filter({ hasText: text });

  await decide("Client asked for changes", async (d) => d.getByLabel(/What they asked for/).fill("PRIVATE bigger title"), "Record change request");
  await dialog.getByRole("alert").filter({ hasText: /how the client told you/ }).waitFor();
  check("a client decision needs to say how they told us", true);
  await told(dialog, "Email");
  await dialog.getByLabel(/Our due date/).fill(iso(REDO_DUE));
  await dialog.getByRole("button", { name: "Record change request" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.getByText("Client asked for changes, needs a new version").waitFor();
  await definition("Changes requested").waitFor();
  check("a change request puts it back with the team", (await definition(shown(REDO_DUE)).count()) === 1);

  await decide("Withdraw this decision", async (d) => d.getByLabel(/Why it is being withdrawn/).fill("Wrong book"), "Withdraw decision");
  await dialog.waitFor({ state: "hidden" });
  await definition("With client").waitFor();
  check("withdrawing restores the earlier date and next step",
    (await definition(shown(SENT_DUE)).count()) === 1 &&
    (await definition("Approve the cover or ask for changes").count()) === 1);

  await decide("Client approved", async (d) => told(d, "Phone call"), "Record approval");
  await dialog.waitFor({ state: "hidden" });
  await panel.getByText("Approved by the client").waitFor();
  await definition(/^Approved$/).waitFor();
  const history = page.getByRole("list", { name: "Review of version 2" });
  const text = await history.innerText();
  check("who approved which version, how and when, is on record",
    /Client approved, phone call on \d+ \w{3} \d{4}, \d\d:\d\d\. Recorded by Test Admin/.test(text) &&
    /Client asked for changes, email on/.test(text) && /Client decision withdrawn/.test(text),
    text.replace(/\s+/g, " ").slice(-300));
  const approved = await (await context.request.get(`${base}/api/projects/${endId}/status`)).text();
  check("status says approved, without what was written about it",
    approved.includes('"status":"approved"') && !approved.includes("PRIVATE"));
  await page.screenshot({ path: `${shots}/decisions.png`, fullPage: true });

  await page.getByRole("button", { name: "Start new version" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Due date/).fill(iso(V3_DUE));
  await dialog.getByRole("button", { name: "Start version 3" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.getByText("Not yet submitted for internal review.").waitFor();
  await openEdit();
  await dialog.getByLabel("Status", { exact: true }).click();
  const fresh = await page.getByRole("option").allInnerTexts();
  check("a new version offers no way to the client by hand",
    !fresh.includes("With client") && !fresh.includes("Approved") && !fresh.includes("Changes requested"), fresh.join(", "));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await panel.getByRole("button", { name: "Submit for review" }).click();
  await panel.getByRole("button", { name: "Return" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel(/What needs fixing/).fill("Title is misspelled");
  await dialog.getByRole("button", { name: "Return to the team" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.getByText("Returned, needs a new version").waitFor();
  await page.getByRole("button", { name: "Start new version" }).click();
  dialog = page.getByRole("dialog");
  check("after a return, the client's date is carried into the new version",
    (await dialog.getByLabel(/Due date/).inputValue()) === iso(V3_DUE));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // ---- Revision rounds ----
  await tabs.getByRole("link", { name: "Plans" }).click();
  await page.waitForURL("**/plans");
  await page.waitForLoadState("networkidle");
  await silver.getByRole("button", { name: "Edit" }).click();
  dialog = page.getByRole("dialog");
  await choose(dialog, "Revision rule", "A set number");
  await dialog.getByLabel("Revision rounds included").fill("0");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.goto(deliverableUrl);
  await page.waitForLoadState("networkidle");
  const rounds = page.getByRole("region", { name: "Revision rounds" });
  await rounds.getByText(/0 used, unlimited \(Global Publishing Plan\)/).waitFor();
  check("without a chosen purchase, the publishing plan sets the allowance", true);
  await openEdit();
  await choose(dialog, "Covered by purchase (sets the revision allowance)", silverName);
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await dialog.waitFor({ state: "hidden" });
  await rounds.getByText(/0 used, none included/).waitFor();
  check("a deliverable can point to a particular purchase", true);

  await page.getByRole("button", { name: "Start new version" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Start version 4" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.getByRole("button", { name: "Submit for review" }).click();
  await panel.getByRole("button", { name: "Approve", exact: true }).click();
  dialog = page.getByRole("dialog");
  for (const box of await dialog.getByRole("checkbox").all()) await box.click();
  await dialog.getByRole("button", { name: "Approve" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.getByRole("button", { name: "Mark sent to client" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Mark as sent" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.getByRole("button", { name: "Client asked for changes", exact: true }).click();
  dialog = page.getByRole("dialog");
  const notice = await dialog.getByRole("note", { name: "Revision round" }).innerText();
  check("the form warns before a request that goes beyond the allowance",
    /revision round 1\. None are included, so it is beyond the allowance/.test(notice), notice);
  await told(dialog, "Message");
  await dialog.getByLabel(/What they asked for/).fill("PRIVATE warmer colours\nPRIVATE bigger name");
  await dialog.getByText("One revision round with 2 changes to tick off:").waitFor();
  await page.screenshot({ path: `${shots}/change-request.png` });
  await dialog.getByRole("button", { name: "Record change request" }).click();
  await dialog.waitFor({ state: "hidden" });
  await rounds.getByRole("alert").filter({ hasText: /1 round beyond the allowance/ }).waitFor();
  const roundOne = rounds.getByRole("listitem", { name: "Round 1" });
  check("it is recorded and flagged, with one item per requested change",
    (await roundOne.getByRole("list", { name: "Changes in round 1" }).getByRole("listitem").count()) === 2 &&
    (await roundOne.getByText("Beyond allowance").count()) === 1);
  const warmer = { name: "Done: PRIVATE warmer colours" };
  await saving(() => roundOne.getByRole("checkbox", warmer).click());
  await page.reload();
  await page.waitForLoadState("networkidle");
  check("a ticked change stays ticked", await roundOne.getByRole("checkbox", warmer).isChecked());
  await roundOne.getByLabel(/Add a change to round 1/).fill("PRIVATE new tagline");
  await roundOne.getByRole("button", { name: "Add change", exact: true }).click();
  await roundOne.getByText("PRIVATE new tagline").waitFor();
  check("requested changes can be ticked off and added to, still as one round",
    (await rounds.getByText(/1 used, none included/).count()) === 1);

  await go("My work");
  await rowWith(attention, "End To End Book", "Over allowance: 1 used, none included").waitFor();
  check("My work flags the overage", true);
  await page.goto(deliverableUrl);
  await page.waitForLoadState("networkidle");
  await roundOne.getByRole("button", { name: "Make complimentary" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel(/What is being given at no charge/).fill("PRIVATE goodwill round");
  await dialog.getByRole("button", { name: "Approve as complimentary" }).click();
  await dialog.waitFor({ state: "hidden" });
  await roundOne.getByText(/approved by Test Admin/).waitFor();
  check("approving it as complimentary is documented and clears the flag",
    (await rounds.getByRole("alert").count()) === 0);
  const roundStatus = await (await context.request.get(`${base}/api/projects/${endId}/status`)).text();
  check("rounds, requested changes and complimentary notes stay out of project status",
    !/PRIVATE|complimentary|rounds":\{/i.test(roundStatus));
  await page.screenshot({ path: `${shots}/rounds.png`, fullPage: true });

  await tabs.getByRole("link", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Add deliverable" }).click();
  dialog = page.getByRole("dialog");
  await choose(dialog, "Type", "Editorial review");
  await choose(dialog, "Waiting on", "Team");
  await dialog.getByRole("button", { name: "Add deliverable" }).click();
  await dialog.waitFor({ state: "hidden" });
  await deliverables.getByRole("link", { name: "Editorial review v1" }).click();
  await page.waitForURL("**/deliverables/**");
  await page.waitForLoadState("networkidle");
  const pathLabel = "Client’s revision path after the editorial review";
  check("no revision path is offered before the client has the review",
    (await rounds.getByLabel(pathLabel).count()) === 0);
  await panel.getByRole("button", { name: "Submit for review" }).click();
  await panel.getByRole("button", { name: "Approve", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Approve" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.getByRole("button", { name: "Mark sent to client" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Mark as sent" }).click();
  await dialog.waitFor({ state: "hidden" });
  await saving(() => choose(rounds, pathLabel, "Team-assisted revisions"));
  await page.reload();
  await page.waitForLoadState("networkidle");
  check("the client's revision path is recorded",
    (await rounds.getByLabel(pathLabel).innerText()).includes("Team-assisted revisions"));

  // ---- Boards ----
  const clients = await (await context.request.get(`${base}/api/leads`)).json();
  const post = async (path, data) =>
    (await context.request.post(`${base}/api${path}`, { headers: { origin: base }, data })).json();
  const boardBook = await post("/projects", {
    clientId: clients.find((c) => c.name === "Walkthrough Client").id,
    bookTitle: "Board Book",
  });
  await post(`/projects/${boardBook.id}/deliverables`, { type: "cover", waitingOn: "team" });
  // Wide enough for every column to be in view while dragging.
  await page.setViewportSize({ width: 1900, height: 900 });
  await go("Deliverables");
  await page.waitForURL("**/deliverables");
  await page.waitForLoadState("networkidle");
  const board = page.getByRole("region", { name: "Deliverables by status" });
  const column = (name) => board.getByRole("region", { name, exact: true });
  const cardIn = (name, title) => column(name).getByRole("listitem", { name: title, exact: true });
  const v1 = "Cover v1, Board Book";

  /** Picks a card up with the mouse and holds it over a column. */
  async function hold(card, target) {
    await card.scrollIntoViewIfNeeded();
    const from = await card.boundingBox();
    const to = await target.boundingBox();
    await page.mouse.move(from.x + 12, from.y + from.height - 6);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 15 });
  }
  const drag = async (card, target) => {
    await hold(card, target);
    await page.mouse.up();
  };

  await saving(() => drag(cardIn("Not started", v1), column("In progress")));
  await cardIn("In progress", v1).waitFor();
  check("dragging a card to In progress saves it", true);

  await hold(cardIn("In progress", v1), column("Approved"));
  await column("Approved").getByText("The client has to have it first").waitFor();
  check("a column a card cannot go to says why", true);
  await page.mouse.up();
  await cardIn("In progress", v1).waitFor();
  check("dropping there changes nothing", (await cardIn("Approved", v1).count()) === 0);

  await drag(cardIn("In progress", v1), column("Internal review"));
  await cardIn("Internal review", v1).getByText("Awaiting internal review").waitFor();
  check("dragging to Internal review submits it", true);

  await cardIn("Internal review", v1).getByRole("button", { name: "Review: Cover v1" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox").first().waitFor();
  for (const box of await dialog.getByRole("checkbox").all()) await box.click();
  await dialog.getByRole("button", { name: "Approve" }).click();
  await dialog.waitFor({ state: "hidden" });
  await cardIn("Internal review", v1).getByText("Approved, not yet sent").waitFor();
  check("the review can be done from its card", true);

  await drag(cardIn("Internal review", v1), column("With client"));
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Mark as sent" }).waitFor();
  const waiting = await (await context.request.get(`${base}/api/projects/${boardBook.id}/deliverables`)).json();
  check("dragging to With client asks for the same details as the button, before saving",
    waiting[0].status === "internal_review", waiting[0].status);
  await dialog.getByRole("button", { name: "Mark as sent" }).click();
  await dialog.waitFor({ state: "hidden" });
  await cardIn("With client", v1).waitFor();

  // By keyboard: pick up, two columns to the right, drop.
  await cardIn("With client", v1).getByRole("button", { name: `Drag ${v1}` }).focus();
  for (const key of ["Space", "ArrowRight", "ArrowRight", "Space"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
  }
  dialog = page.getByRole("dialog", { name: "Client approved Cover v1" });
  await dialog.waitFor();
  check("a card can be moved with the keyboard", true);
  await told(dialog, "Email");
  await dialog.getByRole("button", { name: "Record approval" }).click();
  await dialog.waitFor({ state: "hidden" });
  await cardIn("Approved", v1).waitFor();

  await cardIn("Approved", v1).getByRole("button", { name: `Move ${v1} to…` }).click();
  const closed = page.getByRole("menuitem", { name: /^Internal review/ });
  check("the Move menu says why a column is closed",
    (await closed.getAttribute("aria-disabled")) === "true" &&
    /Start a new version instead/.test(await closed.innerText()));
  await page.getByRole("menuitem", { name: /^In progress/ }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Start version 2" }).click();
  await dialog.waitFor({ state: "hidden" });
  await cardIn("In progress", "Cover v2, Board Book").waitFor();
  check("the Move menu does what dragging does", true);
  await page.screenshot({ path: `${shots}/deliverables-board.png` });

  await go("Projects");
  await page.getByRole("navigation", { name: "Layout" }).getByRole("link", { name: "Board" }).click();
  await page.waitForURL("**/projects?view=board");
  await page.waitForLoadState("networkidle");
  const stages = page.getByRole("region", { name: "Projects by stage" });
  const stage = (name) => stages.getByRole("region", { name, exact: true });
  const bookIn = (name) => stage(name).getByRole("listitem", { name: "Board Book", exact: true });
  await saving(() => drag(bookIn("Onboarding"), stage("Production")));
  await bookIn("Production").waitFor();
  check("dragging a project changes its stage", true);
  await saving(() => page.getByRole("button", { name: "Undo" }).click());
  await bookIn("Onboarding").waitFor();
  const boardHistory = await (await context.request.get(`${base}/api/projects/${boardBook.id}/timeline`)).text();
  check("the move and the undo are both on the timeline",
    boardHistory.includes("Stage changed from Onboarding to Production") &&
    boardHistory.includes("Stage changed from Production to Onboarding"));
  await page.screenshot({ path: `${shots}/projects-board.png` });

  await page.goto(`${base}/projects/${boardBook.id}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("radio", { name: "Board" }).click();
  await cardIn("In progress", "Cover v2").waitFor();
  check("a project shows its own deliverables as a board", true);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await cardIn("In progress", "Cover v2").waitFor();
  check("the board stays chosen after a reload", page.url().includes("deliverables=board"), page.url());
  await page.getByRole("button", { name: "Log an interaction" }).click();
  const composer = page.getByRole("region", { name: "Timeline" });
  await composer.getByLabel("Summary").fill("typed and not saved");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  let leaving = "";
  page.once("dialog", (d) => { leaving = d.message(); d.dismiss(); });
  await go("Leads");
  check("leaving with an unsaved entry asks first, even with its form closed",
    leaving !== "" && page.url().includes(boardBook.id), leaving);
  await page.getByRole("button", { name: "Log an interaction" }).click();
  await composer.getByLabel("Summary").fill("");
  await page.setViewportSize({ width: 1280, height: 900 });

  // Approved internally, then taken back to in progress by hand: it cannot go in again.
  const edit2 = await post(`/projects/${boardBook.id}/deliverables`, { type: "editorial_review", waitingOn: "team" });
  await post(`/deliverables/${edit2.id}/review`, { action: "submit", version: 1 });
  await post(`/deliverables/${edit2.id}/review`, { action: "approve", version: 1 });
  await context.request.patch(`${base}/api/deliverables/${edit2.id}`, {
    headers: { origin: base }, data: { status: "in_progress" },
  });
  await page.goto(`${base}/projects/${boardBook.id}/deliverables/${edit2.id}`);
  await page.waitForLoadState("networkidle");
  await panel.getByRole("button", { name: "Start new version" }).waitFor();
  check("a decided version moved back by hand leads to a new version, not a refused resubmission",
    (await panel.getByRole("button", { name: "Submit for review" }).count()) === 0 &&
    (await page.getByRole("button", { name: "Start new version" }).count()) === 1);

  // ---- Voice agents: the walk-through plays the platform ----
  await go("Agent inbox");
  await page.getByRole("heading", { name: "Agent inbox" }).waitFor();
  await page.getByText("Nothing is waiting for you.").waitFor();
  const start = () =>
    context.request.post(`${base}/api/agent-sessions`, {
      headers: { origin: base }, data: { projectId: boardBook.id, flow: "welcome_call" },
    });
  const early = await start();
  check("no call can start while its switch is off", early.status() === 403, early.status());
  await page.getByRole("button", { name: "Turn on welcome calls" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Turn on" }).click();
  await page.getByRole("button", { name: "Turn off welcome calls" }).waitFor();
  check("an admin switches a kind of call on, after being asked", true);

  const call = await (await start()).json();
  // A separate browser profile, so no staff cookie travels with the platform's calls.
  const platform = await browser.newContext();
  const tool = (name, data = {}, headers = {}) =>
    platform.request.post(`${base}/api/agent/tools/${name}`, {
      headers: {
        "x-agent-secret": process.env.AGENT_PLATFORM_SECRET,
        "x-agent-session": call.token,
        ...headers,
      },
      data,
    });
  const asStaff = await context.request.post(`${base}/api/agent/tools/get_status`, {
    headers: { origin: base, "x-agent-session": call.token }, data: {},
  });
  check("a staff sign-in does not open the platform's door", asStaff.status() === 401, asStaff.status());
  const wrong = await tool("get_status", {}, { "x-agent-session": "not-the-token" });
  check("a wrong session token is refused", wrong.status() === 401, wrong.status());
  const unasked = await tool("get_status");
  check("nothing is shared before consent", unasked.status() === 403, unasked.status());
  await tool("record_consent", { aiAccepted: true, recordingAccepted: true });
  const briefing = await (await tool("get_status")).text();
  check("the call hears about its own book only",
    briefing.includes("Board Book") && !briefing.includes("Walkthrough Book"));
  const proposed = await tool("propose_correction", { target: "project", field: "genre", value: "Suggested On A Call" });
  const genre = async () =>
    (await (await context.request.get(`${base}/api/projects/${boardBook.id}`)).json()).genre;
  check("a suggestion changes nothing by itself", proposed.ok() && (await genre()) === null);

  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Approve: Correct the genre (Board Book)" }).click();
  await page.getByText("Nothing is waiting for you.").waitFor();
  check("approving it in the inbox makes the change", (await genre()) === "Suggested On A Call");
  const agentHistory = await (await context.request.get(`${base}/api/projects/${boardBook.id}/timeline`)).text();
  check("the timeline names the agent and the approval",
    agentHistory.includes("Voice agent, welcome call") &&
    agentHistory.includes("Approved a voice agent suggestion"));

  await page.getByRole("button", { name: "Details", exact: true }).first().click();
  dialog = page.getByRole("dialog");
  await dialog.getByText("What it did").waitFor();
  await dialog.getByText("Refused", { exact: true }).first().waitFor();
  check("the call's record shows what was refused", true);
  await page.screenshot({ path: `${shots}/agent-call.png` });
  await dialog.getByRole("button", { name: "Stop this call" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Stop", exact: true }).click();
  await dialog.getByRole("button", { name: "Stop this call" }).waitFor({ state: "hidden" });
  const stopped = await tool("get_status");
  check("a stopped call can do nothing more", stopped.status() === 401, stopped.status());
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await platform.close();

  async function answer(name, how) {
    await page.getByRole("button", { name: "Record an answer" }).click();
    dialog = page.getByRole("dialog");
    await choose(dialog, "About", "Talking with an AI on calls");
    await dialog.getByRole("radio", { name, exact: true }).click();
    await choose(dialog, "How they told us", "By email");
    await dialog.getByLabel("What shows this?").fill(how);
    await dialog.getByRole("button", { name: "Record answer" }).click();
    await dialog.waitFor({ state: "hidden" });
  }
  await page.goto(`${base}/leads/${boardBook.clientId}`);
  await page.waitForLoadState("networkidle");
  await answer("Said no, or withdrew", "Wrote to say no AI calls");
  await page.getByRole("region", { name: "AI call consent" }).getByText("Said no", { exact: true }).waitFor();
  const refused = await start();
  check("a client who said no cannot be given an agent call", refused.status() === 409, refused.status());
  await answer("Agreed", "Wrote again to say it is fine");
  check("the latest answer counts", (await start()).ok());

  const missing = await page.goto(`${base}/projects/not-a-real-id`);
  check("unknown project gives not found", missing.status() === 404, missing.status());

  const cross = await context.request.post(`${base}/api/leads`, {
    headers: { origin: "http://evil.example" }, data: { name: "Nope" },
  });
  check("cross-site write is blocked", cross.status() === 403, cross.status());
  const bad = await context.request.post(`${base}/api/leads`, {
    headers: { origin: base }, data: { name: "" },
  });
  check("invalid input gives a clear error", bad.status() === 400, (await bad.json()).error);

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  check("sign out ends the session", (await context.request.get(`${base}/api/projects`)).status() === 401);

  await signIn(pm);
  await page.waitForURL("**/my-work");
  const myProjects = page.getByRole("region", { name: "My projects" });
  await rowWith(myProjects, new RegExp(`Walkthrough Book.*Cover v1.*Nadia PM.*${shown(LATER)}`)).waitFor();
  await rowWith(attention, "Chase the designer", "Walkthrough Book", "Due today").waitFor();
  check("a task due today is listed once", (await page.getByText("Chase the designer").count()) === 1);
  check("PM's My work shows their project, bottleneck and today's task",
    (await myProjects.getByText("Northbound").count()) === 0);
  await page.screenshot({ path: `${shots}/my-work.png`, fullPage: true });
  await page.getByRole("button", { name: "Complete: Chase the designer" }).click();
  await attention.getByText("Nothing is overdue or due today.").waitFor();
  check("finishing a task clears it from My work", true);
  check("PM has no Staff link", (await page.getByRole("link", { name: "Staff" }).count()) === 0);

  await page.getByRole("link", { name: /Nadia PM/ }).first().click();
  await page.waitForURL("**/account");
  await page.waitForLoadState("networkidle");
  const newPassword = "my-own-new-password";
  await page.getByLabel("Current password").fill(pm.password);
  await page.getByLabel(/^New password/).fill(newPassword);
  await page.getByLabel("Repeat new password").fill(newPassword);
  await page.getByRole("button", { name: "Change password" }).click();
  await page.getByRole("status").filter({ hasText: "Password changed" }).waitFor();
  check("staff can change their own password and stay signed in",
    (await context.request.get(`${base}/api/my-work`)).status() === 200);
  pm.password = newPassword;
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  // Sign-in allows only a few attempts in ten seconds from one address.
  await page.waitForTimeout(11000);
  await signIn(pm);
  await page.waitForURL("**/my-work");
  check("new password works at sign-in", true);
  const staffPage = await page.goto(`${base}/staff`);
  check("PM cannot open the Staff page", staffPage.status() === 404, staffPage.status());
  const add = await context.request.post(`${base}/api/staff`, {
    headers: { origin: base },
    data: { name: "X", email: "x@example.com", role: "ceo", password: "long-enough-password" },
  });
  check("PM cannot add staff through the API", add.status() === 403, add.status());
  const promote = await context.request.post(`${base}/api/auth/update-user`, {
    headers: { origin: base }, data: { role: "ceo" },
  });
  check("PM cannot promote themselves", !promote.ok(), promote.status());
  const signup = await context.request.post(`${base}/api/auth/sign-up/email`, {
    headers: { origin: base },
    data: { name: "X", email: "y@example.com", password: "long-enough-password" },
  });
  check("public sign-up is off", !signup.ok(), signup.status());

  // Task cards: a project's board and a card's own page.
  const walkBoard = `/projects/${walkId}/tasks`;
  await context.request.patch(`${base}/api/projects/${walkId}`, {
    headers: { origin: base },
    data: { budgetCents: 98765400, description: "Anyone on the project may read this." },
  });
  await page.goto(`${base}/projects/${walkId}`);
  await page.getByRole("navigation", { name: "Project" }).getByRole("link", { name: "Tasks" }).click();
  await page.waitForURL(`**${walkBoard}`);
  const cardBoard = page.getByRole("region", { name: "Cards by stage" });
  const stageColumn = (name) => cardBoard.getByRole("region", { name, exact: true });
  await stageColumn("Waiting for Feedback").waitFor();
  const columns = await cardBoard.getByRole("heading", { level: 3 }).allInnerTexts();
  check("the board has the seven stages in order",
    columns.join("|") === "To Do|In Progress|QA / Review Internal|Waiting for Feedback|Completed|On Hold|Cancelled",
    columns.join("|"));

  const offeredHere = await (await context.request.get(`${base}/api/projects/${walkId}/card-options`)).json();
  await page.getByRole("button", { name: "Add a task" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Task name *").fill("Typeset chapter one");
  await dialog.getByLabel("Description").fill("Use the six by nine template.");
  await dialog.getByLabel("Estimated hours *").fill("4");
  await choose(dialog, "Priority *", "Urgent");
  await dialog.getByRole("checkbox", { name: "Eli Editor" }).click();
  await choose(dialog, "Related deliverable", offeredHere.deliverables[0].title);
  await dialog.getByRole("button", { name: "Add task" }).click();
  await dialog.waitFor({ state: "hidden" });
  const typeset = stageColumn("To Do").getByRole("listitem", { name: "Typeset chapter one" });
  await typeset.waitFor();
  check("a card added on the board starts in To Do", true);

  await choose(page, "With priority", "Low");
  await typeset.waitFor({ state: "hidden" });
  check("the board can be filtered by priority, kept in the address",
    page.url().includes("priority=low"));
  await choose(page, "With priority", "Any priority");
  const chase = cardBoard.getByRole("listitem", { name: "Chase the designer" });
  await chase.waitFor();
  await choose(page, "Department", "Writing");
  await chase.waitFor({ state: "hidden" });
  check("the board can be filtered by department", await typeset.isVisible());
  await choose(page, "Department", "Any department");

  await saving(async () => {
    await typeset.getByRole("button", { name: "Move Typeset chapter one to…" }).click();
    await page.getByRole("menuitem", { name: /^In Progress/ }).click();
  });
  await stageColumn("In Progress").getByRole("listitem", { name: "Typeset chapter one" }).waitFor();
  check("a card can be moved to another stage", true);
  await page.screenshot({ path: `${shots}/task-board.png`, fullPage: true });

  const deliverablesNow = async () =>
    (await context.request.get(`${base}/api/projects/${walkId}/deliverables`)).text();
  const untouched = await deliverablesNow();
  await cardBoard.getByRole("link", { name: "Typeset chapter one" }).click();
  await page.waitForURL(`**${walkBoard}/*`);
  const cardUrl = new URL(page.url()).pathname;
  await page.getByRole("heading", { level: 1, name: "Typeset chapter one" }).waitFor();
  const about = page.getByRole("region", { name: "Related deliverable" });
  check("a card says its deliverable has a status of its own",
    (await about.innerText()).includes("not the client’s approval"));
  await saving(() => page.getByRole("button", { name: "Mark complete" }).click());
  await page.getByRole("button", { name: "Completed", exact: true }).waitFor();
  check("completing a card leaves every deliverable as it was", (await deliverablesNow()) === untouched);
  await saving(() => page.getByRole("button", { name: "Completed", exact: true }).click());
  await page.getByRole("button", { name: "Mark complete" }).waitFor();
  await saving(() => choose(page, "Priority", "High"));
  const activity = page.getByRole("region", { name: "Activity" });
  await activity.getByText(/Priority changed from Urgent to High/).waitFor();
  await page.getByRole("button", { name: "Add or remove members" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "Wren Head" }).click();
  await dialog.getByRole("button", { name: "Save members" }).click();
  await dialog.waitFor({ state: "hidden" });
  await activity.getByText(/Members added: Wren Head/).waitFor();
  check("a card keeps its own activity, with earlier entries a click away", true);
  await activity.getByRole("button", { name: /^View more/ }).click();
  await activity.getByText(/Task added for Nadia PM/).waitFor();
  await page.screenshot({ path: `${shots}/card.png`, fullPage: true });

  // Someone limited to task work: their own page, and nothing else.
  await context.clearCookies();
  await page.waitForTimeout(11000);
  await signIn(worker);
  await page.waitForURL("**/my-work");
  await page.getByRole("region", { name: "My tasks" }).waitFor();
  const offered = await menu.getByRole("link").allInnerTexts();
  check("an employee is offered only My work", offered.join() === "My work", offered.join());
  for (const path of ["/projects", "/leads", "/deliverables", "/agent-inbox", "/staff", `/projects/${boardBook.id}`]) {
    await page.goto(base + path);
    await page.getByText("Page not found", { exact: true }).waitFor();
    // Pages with a loading skeleton have answered 200 before they refuse, so the
    // whole response is read to be sure nothing came with it.
    const sent = await (await context.request.get(base + path)).text();
    const leaked = ["Walkthrough Client", "Board Book", "Northbound"].filter((name) => sent.includes(name));
    check(`an employee cannot open ${path.replace(boardBook.id, "a project")}`, leaked.length === 0, leaked.join());
  }
  for (const path of ["/projects", "/leads", "/staff", "/board/projects", "/agent-inbox", `/projects/${boardBook.id}/status`, `/projects/${boardBook.id}/timeline`, `/projects/${boardBook.id}/plans`]) {
    const r = await context.request.get(`${base}/api${path}`);
    check(`an employee is refused /api${path.replace(boardBook.id, "(a project)")}`, r.status() === 403, r.status());
  }
  const sneak = await context.request.post(`${base}/api/projects/${boardBook.id}/tasks`, {
    headers: { origin: base }, data: { title: "Sneaked in", estimatedHours: 1, priority: "low" },
  });
  check("a project an employee is not on does not exist for adding cards", sneak.status() === 404, sneak.status());
  check("an employee still has My work", (await context.request.get(`${base}/api/my-work`)).status() === 200);

  // ...and the boards of the projects they have been brought onto.
  await page.goto(`${base}/my-work`);
  await page.getByRole("region", { name: "My projects" }).getByRole("link", { name: "Walkthrough Book" }).click();
  await page.waitForURL(`**${walkBoard}`);
  await cardBoard.getByRole("listitem", { name: "Typeset chapter one" }).waitFor();
  await page.getByRole("region", { name: "About this project" }).getByText("Anyone on the project may read this.").waitFor();
  check("an employee sees the board of a project they are on",
    (await page.getByRole("navigation", { name: "Project" }).count()) === 0 &&
    (await page.getByRole("button", { name: "Add a task" }).count()) === 0);
  let given = "";
  for (const path of [walkBoard, cardUrl, `/api/projects/${walkId}/board`, `/api/tasks/${cardUrl.split("/").pop()}`]) {
    given += await (await context.request.get(base + path)).text();
  }
  const withheld = ["Walkthrough Client", "walk@example.com", "98765400", "987,654", "Secret internal remark", "PRIVATE"]
    .filter((secret) => given.includes(secret));
  check("the board and card give them nothing about the client, money, notes or the timeline",
    given.includes("Typeset chapter one") && withheld.length === 0, withheld.join());

  await cardBoard.getByRole("link", { name: "Typeset chapter one" }).click();
  await page.getByRole("heading", { level: 1, name: "Typeset chapter one" }).waitFor();
  check("a member can move a card but not complete or rewrite it",
    (await page.getByRole("button", { name: "Mark complete" }).count()) === 0 &&
    (await page.getByRole("button", { name: "Edit", exact: true }).count()) === 0);
  await saving(() => choose(page, "Stage", "QA / Review Internal"));
  await page.getByRole("region", { name: "Activity" }).getByText(/to QA \/ Review Internal/).waitFor();
  check("their move is recorded on the card", true);
  const uninvited = await context.request.post(`${base}/api/projects/${walkId}/tasks`, {
    headers: { origin: base }, data: { title: "Sneaked in", estimatedHours: 1, priority: "low" },
  });
  check("an employee cannot add a card even to a project they are on", uninvited.status() === 403, uninvited.status());
  const other = await context.request.get(`${base}/api/projects/${boardBook.id}/board`);
  check("another project’s board does not exist for them", other.status() === 404, other.status());

  await context.clearCookies();
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    const r = await context.request.post(`${base}/api/auth/sign-in/email`, {
      headers: { origin: base }, data: { email: pm.email, password: "guess-guess-guess" },
    });
    statuses.push(r.status());
  }
  check("repeated wrong passwords are slowed down", statuses.includes(429), statuses.join(","));
  check("no browser script errors", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 600));
} catch (error) {
  failures++;
  console.log("FAIL walk-through stopped:", error.message.slice(0, 900));
  await page.screenshot({ path: `${shots}/failure.png` });
  console.log("page errors:", pageErrors.join(" | ").slice(0, 600));
} finally {
  await browser.close();
  console.log(failures ? `${failures} failure(s)` : "All checks passed");
  process.exitCode = failures ? 1 : 0;
}
