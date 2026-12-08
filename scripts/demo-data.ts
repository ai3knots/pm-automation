// Made-up data for trying out every screen. Everything goes through the same
// services as the app, so histories, rounds and timelines obey the same rules.
// All people, books and addresses here are invented.
import { eq, inArray } from "drizzle-orm";

import type { Db } from "../src/db/client";
import {
  agentProposals,
  agentSessions,
  attachments,
  callPreps,
  comments,
  concerns,
  healthEvents,
} from "../src/db/schema";
import { type InlineNode, textComment } from "../src/lib/comment-doc";
import { dateIn } from "../src/lib/dates";
import { screenText } from "../src/lib/screen";
import { COVER_CHECKS, type CoverChecks, type StaffDto } from "../src/lib/domain";
import type { AgentFlow, AgentToolName, TranscriptLine } from "../src/lib/agent";
import { type Department, isAdmin, type StaffRole } from "../src/lib/roles";
import type { TaskPriority, TaskStage } from "../src/lib/task-board";
import { performTool } from "../src/server/agent/dispatch";
import { decideProposal, listProposals } from "../src/server/agent/proposals";
import { createSession, saveTranscript } from "../src/server/agent/sessions";
import { saveBookDetails } from "../src/server/book-details";
import { fillFromBrief } from "../src/server/brief-fill";
import { saveBrief } from "../src/server/briefs";
import { addAttachment } from "../src/server/attachments";
import { addComment } from "../src/server/comments";
import { isProjectMember } from "../src/server/project-access";
import { addDiscoveryNote, getCallPrep, saveCallPrep } from "../src/server/call-prep";
import {
  createDeliverable,
  getDeliverable,
  listDeliverables,
  setDeliverableArchived,
  updateDeliverable,
} from "../src/server/deliverables";
import { setDoNotCall } from "../src/server/do-not-call";
import { approveSpokenPromises, confirmHandoff, getHandoff, saveHandoff } from "../src/server/handoff";
import { raiseConcern, recordHealth, updateConcern } from "../src/server/health";
import { closeLead, createLead, listLeads, reopenLead, updateLead } from "../src/server/leads";
import { addPlan, updatePlan } from "../src/server/plans";
import { createProject, listProjects, updateProject } from "../src/server/projects";
import { reviewDeliverable } from "../src/server/reviews";
import {
  addRevisionItem,
  approveComplimentary,
  getRevisions,
  updateRevisionItem,
  withdrawComplimentary,
} from "../src/server/revision-work";
import { findStaffByEmail, insertStaff, listStaff, updateStaff } from "../src/server/staff";
import { createTask, getCardOptions, listProjectTasks, updateTask } from "../src/server/tasks";
import { businessTimeZone } from "../src/server/time-zone";
import { logInteraction } from "../src/server/timeline";
import { createVersion, listVersions, updateVersion } from "../src/server/versions";

export const DEMO_STAFF = {
  priya: { name: "Priya Raman", email: "priya.demo@example.com", role: "project_manager_sales" },
  dana: { name: "Dana Okafor", email: "dana.demo@example.com", role: "project_manager_sales" },
  marcus: { name: "Marcus Bell", email: "marcus.demo@example.com", role: "upseller" },
  // Deactivated at the end, to show how someone who has left looks.
  sam: { name: "Sam Whitlock", email: "sam.demo@example.com", role: "upseller" },
} as const;

type TeamMember = {
  name: string;
  email: string;
  role: StaffRole;
  department?: Department;
  /** The key of their head, who must come earlier in this list. */
  head?: string;
};

const person = (name: string, role: StaffRole, extra: Partial<TeamMember> = {}): TeamMember => ({
  name,
  email: `${name.split(" ")[0].toLowerCase()}.demo@example.com`,
  role,
  ...extra,
});

/** One person or more in every other role. With the people above and the owner, all are covered. */
export const DEMO_TEAM = {
  helena: person("Helena Voss", "vp"),
  tomas: person("Tomas Reyes", "it"),
  grace: person("Grace Lin", "upsale_head"),
  omar: person("Omar Haddad", "front_sale_head"),
  bianca: person("Bianca Rossi", "front_seller", { head: "omar" }),
  samira: person("Samira Aziz", "hr_manager"),
  nora: person("Nora Kingsley", "writing_head"),
  felix: person("Felix Brandt", "design_head"),
  arjun: person("Arjun Mehta", "development_head"),
  chloe: person("Chloe Martin", "publishing_smm_head"),
  daniel: person("Daniel Osei", "marketing_head"),
  yuki: person("Yuki Tanaka", "animation_head"),
  leo: person("Leo Park", "employee", { department: "editing", head: "nora" }),
  mina: person("Mina Farouk", "employee", { department: "websites", head: "arjun" }),
  ivy: person("Ivy Chen", "production_member", { department: "cover_design", head: "felix" }),
  noah: person("Noah Berg", "production_member", { department: "publishing", head: "chloe" }),
  ada: person("Ada Nwosu", "production_member", { department: "animation", head: "yuki" }),
};

/**
 * Priority, estimated hours and start (days from today) for the everyday cards,
 * which the project stories below name in one line.
 */
const EVERYDAY: Record<string, [TaskPriority, number, number | null]> = {
  "Run the welcome call": ["high", 1, 0],
  "Chase the final manuscript file": ["high", 0.5, -4],
  "Send the welcome pack": ["medium", 0.5, -5],
  "Check the handoff and confirm it": ["high", 0.5, -1],
  "Ask for the missing editing brief answers": ["medium", 0.5, -3],
  "Assign an editor": ["medium", 0.5, 0],
  "Review the cover concept": ["high", 1, -1],
  "Follow up on the editorial report": ["urgent", 0.5, -4],
  "Order a printed proof": ["low", 0.5, null],
  "Book a stock photo licence": ["low", 1, -12],
  "Send the approved cover to Theo": ["urgent", 0.5, 0],
  "Brief the illustrator on the returned openers": ["high", 1, -1],
  "Revise chapter 9 pacing": ["high", 6, -2],
  "Collect the missing cover answers": ["medium", 0.5, -6],
  "Ask whether the committee has met": ["low", 0.5, null],
  "Decide on the extra cover round": ["urgent", 1, -4],
  "Fix the interior layout notes": ["high", 3, -3],
  "Second proofreading pass": ["medium", 5, 0],
  "Collect final approval on the interior": ["high", 0.5, 0],
  "Upload files to the retail platforms": ["medium", 2, 1],
  "Draft the launch calendar": ["low", 3, 2],
  "Pull last month’s sales figures": ["low", 1, 3],
  "Send the final files archive": ["medium", 1, -63],
  "Copyedit chapters four to six": ["medium", 10, -3],
  "Check the spine lettering on the cover": ["high", 1, -1],
  "Draft the author website outline": ["medium", 4, 1],
  "Plan the interior layout": ["high", 5, -7],
};

const allPassed = Object.fromEntries(COVER_CHECKS.map((c) => [c.key, true])) as CoverChecks;

type Ref = { id: string };
type Deliverable = Awaited<ReturnType<typeof createDeliverable>>;

/** Short forms of the services, for telling each project's story. */
function tools(db: Db) {
  const today = dateIn(businessTimeZone(), new Date());
  /** A calendar date this many days from today. */
  const day = (offset: number) => {
    const [year, month, date] = today.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, date + offset)).toISOString().slice(0, 10);
  };
  const moment = (offset: number, hour: number) => {
    const time = new Date();
    time.setDate(time.getDate() + offset);
    time.setHours(hour, 15, 0, 0);
    return time;
  };
  /** Never later than an hour ago, whatever time of day this runs. */
  const past = (daysAgo: number, hour = 10) =>
    new Date(Math.min(moment(-daysAgo, hour).getTime(), Date.now() - 3_600_000)).toISOString();
  const ahead = (days: number, hour = 14) => moment(days, hour).toISOString();

  const add = (by: StaffDto, project: Ref, input: object) =>
    createDeliverable(db, by, project.id, input);

  /** The note and file link on the current version. */
  async function describe(by: StaffDto, d: Ref, details: { note?: string; fileUrl?: string }) {
    const [current] = await listVersions(db, d.id);
    await updateVersion(db, by, current.id, details);
  }

  async function review(by: StaffDto, d: Ref, action: string, extra: object = {}) {
    const { version } = await getDeliverable(db, d.id);
    return reviewDeliverable(db, by, d.id, { action, version, ...extra });
  }
  const approve = (by: StaffDto, d: Deliverable, extra: object = {}) =>
    review(by, d, "approve", { ...(d.type === "cover" ? { checks: allPassed } : {}), ...extra });

  /** Submitted, approved internally and sent. */
  async function send(team: StaffDto, reviewer: StaffDto, d: Deliverable, sent: object = {}) {
    await review(team, d, "submit");
    await approve(reviewer, d);
    return review(team, d, "send", sent);
  }

  /** One full round: sent to the client, who asks for these changes. */
  async function changesRound(
    team: StaffDto,
    reviewer: StaffDto,
    d: Deliverable,
    changes: string[],
    channel: "call" | "email" | "message" | "meeting",
    next: object = {},
  ) {
    await send(team, reviewer, d);
    return review(team, d, "client_changes", { channel, comment: changes.join("\n"), ...next });
  }

  /** Ticks off the first `done` requested changes of a round. */
  async function tick(by: StaffDto, d: Ref, round: number, done: number) {
    const { rounds } = await getRevisions(db, by, d.id);
    for (const item of rounds[round - 1].items.slice(0, done)) {
      await updateRevisionItem(db, by, item.id, { status: "done" });
    }
    return rounds[round - 1];
  }

  const log = async (
    by: StaffDto,
    project: Ref,
    kind: "call" | "email" | "message" | "note",
    /** Null: it happened just now, so it sits at the top of the timeline. */
    daysAgo: number | null,
    summary: string,
    extra: { clientSafe?: boolean; correctsEntryId?: string } = {},
  ) => {
    // A moment apart, so that entries logged as of now keep their order.
    if (daysAgo === null) await new Promise((done) => setTimeout(done, 5));
    return logInteraction(db, by, project.id, {
      kind,
      summary,
      ...(daysAgo === null ? {} : { occurredAt: past(daysAgo) }),
      ...extra,
    });
  };

  async function task(
    by: StaffDto,
    project: Ref,
    title: string,
    owner: StaffDto,
    dueDate: string | null,
    stage: TaskStage = "todo",
    card: {
      description?: string;
      priority?: TaskPriority;
      estimatedHours?: number;
      startDate?: string;
      memberIds?: string[];
      relatedTaskId?: string;
    } = {},
  ) {
    const [priority, estimatedHours, start] = EVERYDAY[title] ?? ["medium", 1, null];
    const created = await createTask(db, by, project.id, {
      title,
      ownerId: owner.id,
      dueDate,
      priority,
      estimatedHours,
      ...(start === null ? {} : { startDate: day(start) }),
      ...card,
    });
    if (stage !== "todo") await updateTask(db, by, created.id, { stage });
  }

  return {
    day,
    past,
    ahead,
    add,
    describe,
    review,
    approve,
    send,
    changesRound,
    tick,
    log,
    task,
  };
}

const file = (path: string) => `https://files.example.com/${path}`;

const coverAnswers = (a: {
  title: string;
  author: string;
  email: string;
  category: "fiction" | "non_fiction";
  concept: string;
  about: string;
  keywords: string[];
  subtitle?: string;
}) => ({
  title: a.title,
  ...(a.subtitle ? { subtitle: a.subtitle } : {}),
  authorName: a.author,
  contactEmail: a.email,
  category: a.category,
  isbnAnswer: "Needs one assigned.",
  trimSizes: ["6x9"],
  concept: a.concept,
  backCoverText: "A short summary, two review quotes and the author’s one-line biography.",
  aboutBook: a.about,
  keywords: a.keywords,
  styleCategory: "illustration",
});

const formattingAnswers = (a: {
  title: string;
  author: string;
  email: string;
  category: "fiction" | "non_fiction" | "childrens";
  keywords: string[];
  categories: string[];
  description: string;
  subtitle?: string;
}) => ({
  title: a.title,
  ...(a.subtitle ? { subtitle: a.subtitle } : {}),
  authorName: a.author,
  contactEmail: a.email,
  contributors: "None.",
  category: a.category,
  bookDescription: a.description,
  platforms: ["amazon_kdp", "ingramspark", "kobo"],
  formats: ["ebook", "paperback"],
  trimSizes: ["6x9"],
  hasPublishingAccount: false,
  ownsPublishingRights: true,
  manuscriptFinalized: "Yes, after the last proofreading pass.",
  keywords: a.keywords,
  publishingCategories: a.categories,
  ebookPrice: "$4.99",
  printPrice: "Paperback around $14.99, hardcover to be decided.",
  formattingInstructions: "Chapter titles centred, with a small ornament between scenes.",
  fontPreferences: "A readable serif, nothing condensed.",
});

const editingAnswers = (author: string, email: string, words: number, focus: string) => ({
  authorName: author,
  contactEmail: email,
  bookDescription: "A completed manuscript that has had one round of self-editing.",
  wordCount: words,
  serviceTypes: ["line", "copyediting", "proofreading"],
  deadline: "Edited manuscript wanted within six weeks.",
  previouslyEdited: "Only by the author and two early readers.",
  focusAreas: focus,
  wantsContentFeedback: "Yes, especially on pacing in the middle third.",
  additionalRequirements: "Please keep British spelling throughout.",
  styleGuide: "Chicago Manual of Style.",
  areasToEdit: "Dialogue punctuation and repeated phrases.",
});

async function build(db: Db, you: StaffDto, password: string) {
  const { day, past, ahead, add, describe, review, approve, send, changesRound, tick, log, task } =
    tools(db);

  const staff = {} as Record<keyof typeof DEMO_STAFF, StaffDto>;
  for (const [key, person] of Object.entries(DEMO_STAFF)) {
    staff[key as keyof typeof DEMO_STAFF] = await insertStaff(db, { ...person, password });
  }
  const { priya, dana, marcus, sam } = staff;

  const client = (name: string, email: string, preferredChannel: string, timeZone: string, n: number) =>
    createLead(db, priya, {
      paid: true,
      name,
      email,
      preferredChannel,
      timeZone,
      phone: `+1 202 555 01${String(n).padStart(2, "0")}`,
    });
  const eleanor = await client("Eleanor Whitcombe", "eleanor@example.com", "Email", "Europe/London", 11);
  const rafael = await client("Rafael Ortega", "rafael@example.com", "Phone call", "America/Chicago", 12);
  const meera = await client("Meera Iyer", "meera@example.com", "WhatsApp message", "Asia/Kolkata", 13);
  const theo = await client("Theo Lindqvist", "theo@example.com", "Email", "Europe/Stockholm", 14);
  const hannah = await client("Hannah Mbeki", "hannah@example.com", "Video call", "Africa/Johannesburg", 15);
  const julian = await client("Julian Park", "julian@example.com", "Text message", "America/Los_Angeles", 16);
  const beatrice = await client("Beatrice Navarro", "beatrice@example.com", "Email", "America/New_York", 17);
  const lucia = await client("Lucia Ferraro", "lucia@example.com", "Phone call", "Europe/Rome", 18);
  const owen = await client("Owen Callaghan", "owen@example.com", "Email", "Europe/Dublin", 19);
  const society = await client("Northshore Heritage Society", "books@example.org", "Monthly meeting", "America/Toronto", 20);
  const colette = await client("Colette Marsh", "colette@example.com", "Phone call", "America/Denver", 21);

  const project = (
    clientRow: Ref,
    bookTitle: string,
    genre: string,
    pm: StaffDto | null,
    am: StaffDto | null,
    extra: object = {},
  ) =>
    createProject(db, you, {
      clientId: clientRow.id,
      bookTitle,
      genre,
      pmId: pm?.id ?? null,
      amId: am?.id ?? null,
      ...extra,
    });
  const buy = (by: StaffDto, p: Ref, planCode: string, dollars: number, startedDaysAgo: number) =>
    addPlan(db, by, p.id, {
      planCode,
      agreedPriceCents: dollars * 100,
      startsOn: day(-startedDaysAgo),
    });
  const brief = (by: StaffDto, p: Ref, type: string, input: object) =>
    saveBrief(db, by, p.id, type, input);
  const handoff = (by: StaffDto, p: Ref, input: object) => saveHandoff(db, by, p.id, input);

  // ── Onboarding: just sold, handoff half filled ────────────────────────────
  const lighthouse = await project(eleanor, "The Lighthouse Keeper’s Daughter", "Historical fiction", you, marcus);
  await buy(marcus, lighthouse, "publishing_kickstarter", 649, 6);
  await brief(marcus, lighthouse, "cover_design", { status: "sent", sentOn: day(-5) });
  await brief(marcus, lighthouse, "editing_proofreading", { status: "sent", sentOn: day(-5) });
  await handoff(marcus, lighthouse, {
    manuscriptStatus: "complete_unedited",
    manuscriptWordCount: 84_000,
    manuscriptNotes: "Delivered as one document. Chapter 14 is still being revised by the author.",
    clientExpectations: "A hardcover ready as a family gift before the spring.",
  });
  await add(marcus, lighthouse, {
    type: "manuscript",
    name: "Final manuscript file",
    waitingOn: "client",
    waitingSince: day(-6),
    dueDate: day(-2),
    clientNextStep: "Send the final manuscript with chapter 14",
    internalNextStep: "Chase on Friday if nothing has arrived",
  });
  await add(you, lighthouse, {
    type: "editorial_review",
    waitingOn: "team",
    dueDate: day(12),
    clientNextStep: "We start the editorial review once the manuscript is complete",
  });
  await task(marcus, lighthouse, "Run the welcome call", you, day(2));
  await task(marcus, lighthouse, "Chase the final manuscript file", you, day(0));
  await task(you, lighthouse, "Send the welcome pack", marcus, day(-4), "completed");
  await log(marcus, lighthouse, "call", 6, "Sales call: confirmed the Kickstarter plan and hardcover as a priority.", { clientSafe: true });
  await log(marcus, lighthouse, "email", 5, "Sent the cover and editing briefs.", { clientSafe: true });
  await log(you, lighthouse, "note", 1, "Author sounded anxious about the timeline. Keep updates frequent.");

  // ── Onboarding: handoff complete, waiting to be confirmed ─────────────────
  const cedar = await project(rafael, "Salt and Cedar", "Literary fiction", priya, you);
  await buy(you, cedar, "publishing_nationwide", 949, 9);
  await brief(you, cedar, "cover_design", {
    status: "submitted",
    sentOn: day(-8),
    submittedOn: day(-2),
    answers: coverAnswers({
      title: "Salt and Cedar",
      author: "R. J. Ortega",
      email: "rafael@example.com",
      category: "fiction",
      concept: "A weathered cedar door half open onto grey water. Quiet, no people.",
      about: "Two brothers rebuild their father’s boathouse over one difficult summer.",
      keywords: ["literary fiction", "brothers", "lake town", "grief", "boats", "family", "summer"],
    }),
  });
  await brief(you, cedar, "formatting_publishing", {
    status: "submitted",
    sentOn: day(-8),
    submittedOn: day(-1),
    answers: { title: "Salt and Cedar", authorName: "R. J. Ortega", contactEmail: "rafael@example.com", formats: ["ebook", "paperback"] },
  });
  await brief(you, cedar, "editing_proofreading", {
    status: "needs_information",
    sentOn: day(-8),
    submittedOn: day(-3),
    answers: { authorName: "R. J. Ortega", wordCount: 71_500, serviceTypes: ["line", "proofreading"] },
  });
  await handoff(you, cedar, {
    manuscriptStatus: "previously_edited",
    manuscriptWordCount: 71_500,
    manuscriptNotes: "Edited once by a freelancer last year.",
    clientExpectations: "Wants to be consulted on every cover direction.",
    promises: ["Two cover concepts to choose from", "A call every other week"],
    futureRequirements: ["May want an audiobook next year"],
    welcomeCallAt: ahead(1, 15),
  });
  await add(you, cedar, {
    type: "editorial_review",
    status: "in_progress",
    waitingOn: "team",
    waitingSince: day(-7),
    dueDate: day(6),
    clientNextStep: "Editor’s report on its way",
  });
  await add(you, cedar, { type: "cover", waitingOn: "team", dueDate: day(18), clientNextStep: "Cover concepts follow the accepted brief" });
  await task(you, cedar, "Check the handoff and confirm it", you, day(0));
  await task(you, cedar, "Ask for the missing editing brief answers", you, day(-1));
  await task(priya, cedar, "Assign an editor", priya, day(3));
  await log(you, cedar, "call", 3, "Client asked whether the cover could avoid showing people. Agreed.", { clientSafe: true });
  await log(you, cedar, "message", 1, "Client confirmed the welcome call slot.", { clientSafe: true });
  await log(priya, cedar, "note", 2, "Preferred editor is booked until next week.");

  // ── Onboarding: handoff confirmed, welcomed by a voice agent ──────────────
  const almanac = await project(colette, "The Orchard Almanac", "Nature writing", priya, marcus);
  await buy(marcus, almanac, "publishing_nationwide", 949, 4);
  await brief(marcus, almanac, "cover_design", { status: "submitted", sentOn: day(-3), submittedOn: day(-1) });
  await brief(marcus, almanac, "formatting_publishing", { status: "sent", sentOn: day(-3) });
  await handoff(marcus, almanac, {
    manuscriptStatus: "complete_unedited",
    manuscriptWordCount: 52_000,
    manuscriptNotes: "Twelve chapters, one for each month, with the author’s own sketches.",
    clientExpectations: "A small hardback that feels like a field notebook.",
    promises: ["A named project manager and account manager"],
    futureRequirements: [],
    welcomeCallAt: past(1, 16),
  });
  await confirmHandoff(db, priya, almanac.id);
  await log(marcus, almanac, "email", 3, "Sent the cover and formatting briefs.", { clientSafe: true });

  // ── Onboarding: brand new, to show the empty states ───────────────────────
  const longWay = await project(lucia, "The Long Way Round", "Memoir", null, you);
  await log(you, longWay, "call", 2, "Early enquiry about a second book. No plan chosen yet.");

  // ── Production: confirmed handoff, review waiting for you ─────────────────
  const banyan = await project(meera, "Beneath the Banyan", "Family saga", you, marcus, { stage: "production" });
  const banyanPlan = await buy(marcus, banyan, "publishing_global", 1699, 34);
  const banyanKeywords = ["family saga", "kerala", "monsoon", "inheritance", "sisters", "1970s", "memory"];
  await brief(marcus, banyan, "cover_design", {
    status: "accepted",
    sentOn: day(-33),
    submittedOn: day(-27),
    answers: coverAnswers({
      title: "Beneath the Banyan",
      subtitle: "A story of three sisters",
      author: "Meera Iyer",
      email: "meera@example.com",
      category: "fiction",
      concept: "A banyan’s hanging roots framing a lit window at dusk. Deep greens and amber.",
      about: "Three sisters return to the family house the year it must be sold.",
      keywords: banyanKeywords,
    }),
  });
  await brief(marcus, banyan, "formatting_publishing", {
    status: "accepted",
    sentOn: day(-33),
    submittedOn: day(-25),
    answers: formattingAnswers({
      title: "Beneath the Banyan",
      subtitle: "A story of three sisters",
      author: "Meera Iyer",
      email: "meera@example.com",
      category: "fiction",
      keywords: banyanKeywords,
      categories: ["Fiction / Family Life", "Fiction / Sagas", "Fiction / Literary"],
      description: "Three sisters, one house, and the monsoon that decides what they keep.",
    }),
  });
  await brief(marcus, banyan, "editing_proofreading", {
    status: "accepted",
    sentOn: day(-33),
    submittedOn: day(-28),
    answers: editingAnswers("Meera Iyer", "meera@example.com", 112_000, "Keep the Malayalam words, and check they are used consistently."),
  });
  // Typed by hand first, so that filling from the briefs shows a disagreement.
  await saveBookDetails(db, you, banyan.id, { subtitle: "A novel of three sisters" });
  await fillFromBrief(db, you, banyan.id, "cover_design");
  await handoff(marcus, banyan, {
    manuscriptStatus: "complete_unedited",
    manuscriptWordCount: 112_000,
    manuscriptNotes: "Long. The author is open to cuts.",
    clientExpectations: "A book that can sit in an independent bookshop without looking self-published.",
    promises: ["Publication on 10 platforms", "Dedicated project manager"],
    futureRequirements: [],
    welcomeCallAt: past(30, 11),
  });
  await confirmHandoff(db, you, banyan.id);

  const banyanCover = await add(marcus, banyan, {
    type: "cover",
    status: "in_progress",
    waitingOn: "team",
    dueDate: day(1),
    planId: banyanPlan.id,
    clientNextStep: "Cover concept coming for your approval",
    internalNextStep: "Check spine width against the final page count",
  });
  await describe(marcus, banyanCover, {
    note: "First concept: banyan roots around a lit window. Back cover uses placeholder quotes.",
    fileUrl: file("banyan/cover-v1.pdf"),
  });
  await review(marcus, banyanCover, "submit");

  const banyanEdit = await add(priya, banyan, { type: "editorial_review", status: "in_progress", waitingOn: "team", planId: banyanPlan.id });
  await describe(priya, banyanEdit, { note: "Report with 14 pages of notes.", fileUrl: file("banyan/editorial-v1.docx") });
  await send(priya, you, banyanEdit, { dueDate: day(-4), clientNextStep: "Read the report and tell us which revision route you prefer" });
  await updateDeliverable(db, you, banyanEdit.id, { waitingSince: day(-11) });

  await add(marcus, banyan, { type: "formatting", status: "in_progress", waitingOn: "team", waitingSince: day(-12), dueDate: day(14), ownerId: dana.id, clientNextStep: "Interior sample pages" });
  await add(you, banyan, { type: "proofreading", waitingOn: "nobody", dueDate: day(30) });
  const duplicate = await add(marcus, banyan, { type: "cover", name: "Duplicate entry", waitingOn: "team" });
  await setDeliverableArchived(db, marcus, duplicate.id, { archived: true });

  await task(you, banyan, "Review the cover concept", you, day(1));
  await task(you, banyan, "Follow up on the editorial report", marcus, day(-3));
  await task(marcus, banyan, "Order a printed proof", you, null);
  await task(marcus, banyan, "Book a stock photo licence", marcus, day(-9), "cancelled");

  await log(marcus, banyan, "call", 24, "Kick-off call. Walked through the plan and the order of work.", { clientSafe: true });
  await log(marcus, banyan, "note", 3, "Editor thinks chapters 9 to 11 could be merged. Raise gently.");
  await log(marcus, banyan, "email", 2, "Sent a friendly reminder about the editorial report.", { clientSafe: true });
  // Logged as of now, so the corrected entries are in view without scrolling back.
  const wrongBook = await log(you, banyan, "call", null, "Client approved the interior fonts.", { clientSafe: true });
  await log(you, banyan, "note", null, "Withdrawn: that call was about another book and was logged here by mistake.", { correctsEntryId: wrongBook.id });
  const promised = await log(marcus, banyan, "message", null, "Told the client the cover concept arrives this Friday.", { clientSafe: true });
  await log(marcus, banyan, "message", null, "Correction: the cover concept arrives early next week, not Friday. Client has been told.", { clientSafe: true, correctsEntryId: promised.id });

  // ── Production: approved but not sent, and a returned illustration ────────
  const harbor = await project(theo, "The Clockwork Harbor", "Middle grade fantasy", you, marcus, { stage: "production" });
  await buy(marcus, harbor, "publishing_nationwide", 999, 28);
  await brief(marcus, harbor, "cover_design", {
    status: "accepted",
    sentOn: day(-27),
    submittedOn: day(-20),
    answers: coverAnswers({
      title: "The Clockwork Harbor",
      author: "T. Lindqvist",
      email: "theo@example.com",
      category: "fiction",
      concept: "A harbour whose cranes are clock hands, seen from a child’s height.",
      about: "A girl discovers the town’s tides are wound by hand.",
      keywords: ["middle grade", "fantasy", "clockwork", "harbour", "adventure", "friendship", "mystery"],
    }),
  });
  await brief(marcus, harbor, "illustration", {
    status: "accepted",
    sentOn: day(-27),
    submittedOn: day(-19),
    answers: {
      contactEmail: "theo@example.com",
      title: "The Clockwork Harbor",
      authorName: "T. Lindqvist",
      sizes: ["6x9"],
      concept: "Twelve chapter openers in ink, plus one fold-out map of the harbour.",
      keywords: ["ink", "maps", "gears", "boats", "lanterns", "gulls", "tides"],
      styleCategory: "Detailed ink line drawing",
    },
  });
  await brief(marcus, harbor, "editing_proofreading", { status: "not_needed" });
  await brief(marcus, harbor, "formatting_publishing", { status: "sent", sentOn: day(-12) });
  await handoff(marcus, harbor, {
    manuscriptStatus: "final_approved",
    manuscriptWordCount: 46_000,
    manuscriptNotes: "Professionally edited before purchase.",
    clientExpectations: "Illustrations matter more than speed.",
    promises: ["One fold-out map"],
    futureRequirements: ["Two sequels planned"],
    welcomeCallAt: past(25, 9),
  });
  await confirmHandoff(db, marcus, harbor.id);

  const harborCover = await add(marcus, harbor, { type: "cover", status: "in_progress", waitingOn: "team", dueDate: day(0), clientNextStep: "Approved cover on its way to you" });
  await describe(marcus, harborCover, { note: "Full wrap with spine.", fileUrl: file("harbor/cover-v1.pdf") });
  await review(marcus, harborCover, "submit");
  await approve(you, harborCover, { comment: "Lovely. Ready to send." });

  const openers = await add(marcus, harbor, { type: "illustrations", name: "Chapter openers", status: "in_progress", waitingOn: "team", waitingSince: day(-8), dueDate: day(-1), ownerId: priya.id, clientNextStep: "Chapter opener samples" });
  await describe(marcus, openers, { note: "First six openers.", fileUrl: file("harbor/openers-v1.pdf") });
  await review(marcus, openers, "submit");
  await review(you, openers, "return", { comment: "Line weight changes between chapters 2 and 5. The gull in chapter 4 has three legs." });

  const map = await add(marcus, harbor, { type: "illustrations", name: "Harbor map", status: "in_progress", waitingOn: "team", dueDate: day(3) });
  await review(marcus, map, "submit");
  await review(you, map, "return", { comment: "Street names are unreadable at print size." });
  await createVersion(db, marcus, map.id, { note: "Larger lettering and a simpler compass rose.", fileUrl: file("harbor/map-v2.pdf"), dueDate: day(3), clientNextStep: "The fold-out map for your approval" });
  await review(marcus, map, "submit");

  const harborEdit = await add(marcus, harbor, { type: "editorial_review", status: "in_progress", waitingOn: "team" });
  await send(marcus, you, harborEdit, { dueDate: day(-15) });
  await review(marcus, harborEdit, "client_approve", { channel: "email", comment: "Happy with the report. Will make the changes myself." });
  await updateDeliverable(db, you, harborEdit.id, { revisionPath: "author" });

  await task(you, harbor, "Send the approved cover to Theo", you, day(0));
  await task(you, harbor, "Brief the illustrator on the returned openers", priya, day(1));
  await log(marcus, harbor, "email", 10, "Shared the illustration schedule.", { clientSafe: true });
  await log(you, harbor, "note", 1, "Illustrator can only do two days a week until the 20th.");

  // ── Production: ghostwriting, with the client's changes to work through ───
  const cartographer = await project(julian, "The Cartographer’s Apprentice", "Historical adventure", you, marcus, { stage: "production" });
  await buy(marcus, cartographer, "ghostwriting_amazon", 1099, 52);
  await brief(marcus, cartographer, "cover_design", { status: "needs_information", sentOn: day(-30), submittedOn: day(-22), answers: { authorName: "Julian Park", contactEmail: "julian@example.com", concept: "An old map with one corner burning." } });
  await handoff(marcus, cartographer, {
    manuscriptStatus: "partial_draft",
    manuscriptWordCount: 22_000,
    manuscriptNotes: "Outline and first three chapters from the author.",
    clientExpectations: "Weekly chapter drafts and a say in the ending.",
    promises: ["Outline within two business days"],
    futureRequirements: ["Interested in a marketing bundle after launch"],
    welcomeCallAt: past(50, 17),
  });
  await confirmHandoff(db, marcus, cartographer.id);
  // Changed after confirmation, so it has to be confirmed again.
  await handoff(marcus, cartographer, { manuscriptWordCount: 31_000, promises: ["Outline within two business days", "A second pass on the ending"] });

  const early = await add(you, cartographer, { type: "manuscript", name: "Chapters 1–6", status: "in_progress", waitingOn: "team" });
  await describe(you, early, { note: "First six chapters, line edited.", fileUrl: file("cartographer/ch1-6-v1.docx") });
  await send(you, you, early, { dueDate: day(5), clientNextStep: "Read chapters 1–6 and send your notes" });

  const late = await add(you, cartographer, { type: "manuscript", name: "Chapters 7–12", status: "in_progress", waitingOn: "team" });
  await changesRound(you, you, late, [
    "Give the apprentice a stronger reason to leave home",
    "Chapter 9 drags before the river crossing",
    "Use the old spelling of the town’s name throughout",
    "End chapter 12 on the discovery, not after it",
  ], "call", { dueDate: day(4), clientNextStep: "Revised chapters 7–12" });
  await tick(you, late, 1, 2);
  const lateRounds = await getRevisions(db, you, late.id);
  await addRevisionItem(db, you, lateRounds.rounds[0].eventId, { description: "Mention the sister again before chapter 11" });

  await add(marcus, cartographer, { type: "cover", status: "in_progress", waitingOn: "team", dueDate: day(9), ownerId: priya.id, internalNextStep: "Waiting on the rest of the cover brief" });
  await task(you, cartographer, "Revise chapter 9 pacing", you, day(2));
  await task(you, cartographer, "Collect the missing cover answers", marcus, day(-2));
  await log(you, cartographer, "call", 14, "Storyline discussion: agreed the ending moves to the coast.", { clientSafe: true });
  await log(marcus, cartographer, "message", 3, "Client asked about adding illustrations. Not in the plan.");

  // ── Production, on hold ───────────────────────────────────────────────────
  const ledger = await project(society, "The Winter Ledger", "Local history", priya, you, { stage: "production", state: "on_hold" });
  await buy(you, ledger, "publishing_nationwide", 899, 75);
  const ledgerCover = await add(priya, ledger, { type: "cover", status: "in_progress", waitingOn: "team" });
  await send(priya, priya, ledgerCover, { dueDate: day(-18), clientNextStep: "Committee to approve the cover" });
  await updateDeliverable(db, priya, ledgerCover.id, { waitingSince: day(-26) });
  await add(priya, ledger, { type: "formatting", status: "on_hold", waitingOn: "nobody" });
  await task(you, ledger, "Ask whether the committee has met", you, day(7));
  await log(you, ledger, "email", 20, "The committee asked to pause until its next meeting.", { clientSafe: true });
  await log(you, ledger, "note", 19, "Do not schedule further work until they confirm funding.");

  // ── Finalization: past the revision allowance ─────────────────────────────
  const mornings = await project(hannah, "A Field Guide to Quiet Mornings", "Non-fiction, wellbeing", dana, you, {
    stage: "finalization",
    package: "Custom interior and cover package",
    revisionPolicy: "limited",
    revisionRounds: 1,
    platforms: "Amazon KDP, Apple Books",
    inclusions: "One round of cover and interior revisions",
  });
  await handoff(you, mornings, {
    manuscriptStatus: "final_approved",
    manuscriptWordCount: 28_000,
    clientExpectations: "Calm design, plenty of white space.",
    promises: [],
    welcomeCallAt: past(40, 13),
  });
  const morningsCover = await add(you, mornings, { type: "cover", status: "in_progress", waitingOn: "team" });
  await describe(you, morningsCover, { note: "Sunrise wash with hand lettering.", fileUrl: file("mornings/cover-v1.pdf") });
  await changesRound(you, dana, morningsCover, ["Warmer colours", "Larger author name"], "email");
  await createVersion(db, you, morningsCover.id, { note: "Warmer palette, larger name.", fileUrl: file("mornings/cover-v2.pdf") });
  await tick(you, morningsCover, 1, 2);
  await changesRound(you, dana, morningsCover, ["Go back to the first lettering", "Try the cup without steam", "Subtitle on one line"], "meeting");
  await createVersion(db, you, morningsCover.id, { note: "Third direction in progress.", dueDate: day(2), clientNextStep: "A revised cover", internalNextStep: "Account manager to decide whether round 2 is charged" });
  await tick(you, morningsCover, 2, 1);

  const interior = await add(you, mornings, { type: "formatting", name: "Interior", status: "in_progress", waitingOn: "team" });
  await describe(you, interior, { note: "Full interior, 6 × 9.", fileUrl: file("mornings/interior-v1.pdf") });
  await changesRound(you, dana, interior, ["More space above chapter titles", "Page numbers at the outer edge", "Fix the widow on page 41"], "email", { dueDate: day(-3), clientNextStep: "Updated interior pages" });
  await tick(you, interior, 1, 1);

  await task(you, mornings, "Decide on the extra cover round", you, day(-1));
  await task(dana, mornings, "Fix the interior layout notes", dana, day(0));
  await log(you, mornings, "call", 5, "Video call: client wants a third cover direction.", { clientSafe: true });
  await log(you, mornings, "note", 4, "This is beyond the single round in the package. Discuss pricing before sending v3.");

  // ── Finalization: your deliverable on someone else's project ──────────────
  const smallHours = await project(owen, "Small Hours", "Poetry", priya, marcus, { stage: "finalization" });
  await buy(marcus, smallHours, "publishing_kickstarter", 699, 61);
  await add(priya, smallHours, { type: "proofreading", status: "in_progress", waitingOn: "team", waitingSince: day(-5), ownerId: you.id, dueDate: day(2), clientNextStep: "Proofread pages for sign-off", internalNextStep: "Second reader on the line breaks" });
  const poems = await add(priya, smallHours, { type: "formatting", status: "in_progress", waitingOn: "team", dueDate: day(8) });
  await review(priya, poems, "submit");
  await review(you, poems, "return", { comment: "Wait for the new section order, then redo the layout." });
  await updateDeliverable(db, priya, poems.id, { internalNextStep: "Resubmit once the new section order is in" });
  const poemsCover = await add(priya, smallHours, { type: "cover", status: "in_progress", waitingOn: "team" });
  await send(priya, priya, poemsCover);
  await review(marcus, poemsCover, "client_approve", { channel: "message" });
  await task(priya, smallHours, "Second proofreading pass", you, day(2));
  await log(marcus, smallHours, "email", 9, "Author sent the new section order.", { clientSafe: true });

  // ── Assessment: complimentary work and a withdrawn decision ───────────────
  const marigold = await project(beatrice, "Letters to Marigold", "Epistolary romance", priya, marcus, { stage: "assessment" });
  const marigoldPlan = await buy(marcus, marigold, "publishing_kickstarter", 699, 96);
  await updatePlan(db, marcus, marigoldPlan.id, { revisionPolicy: "limited", revisionRounds: 2 });
  const letters = await add(priya, marigold, { type: "formatting", status: "in_progress", waitingOn: "team" });
  await describe(priya, letters, { note: "Letters set in a typewriter face.", fileUrl: file("marigold/interior-v1.pdf") });
  await changesRound(priya, priya, letters, ["Less typewriter, more handwriting", "Dates aligned right"], "email");
  await tick(priya, letters, 1, 2);
  await createVersion(db, priya, letters.id, { note: "Softer face, dates moved.", fileUrl: file("marigold/interior-v2.pdf") });
  await changesRound(priya, priya, letters, ["Postscripts should be indented"], "message");
  await tick(priya, letters, 2, 1);
  await createVersion(db, priya, letters.id, { note: "Postscripts indented.", fileUrl: file("marigold/interior-v3.pdf") });
  await changesRound(priya, priya, letters, ["One more look at the chapter ornaments"], "call");
  const third = await tick(priya, letters, 3, 1);
  await approveComplimentary(db, marcus, letters.id, { roundEventId: third.eventId, note: "Ornament tweak given free: our sample showed a different one." });
  await createVersion(db, priya, letters.id, { note: "New ornaments.", fileUrl: file("marigold/interior-v4.pdf") });
  await send(priya, priya, letters, { dueDate: day(3), clientNextStep: "Final approval of the interior" });

  const marigoldCover = await add(priya, marigold, { type: "cover", status: "in_progress", waitingOn: "team" });
  await describe(priya, marigoldCover, { note: "Pressed flower on cream stock.", fileUrl: file("marigold/cover-v1.pdf") });
  await review(priya, marigoldCover, "submit");
  await approve(priya, marigoldCover, {
    checks: { ...allPassed, frontAndBackConsistent: false },
    overrideReason: "The back cover waits for the final blurb. The front can go to the client now.",
  });
  await review(priya, marigoldCover, "send", { dueDate: day(-6) });
  await review(marcus, marigoldCover, "client_approve", { channel: "email" });

  const proof = await add(priya, marigold, { type: "proofreading", status: "in_progress", waitingOn: "team" });
  await send(priya, priya, proof, { dueDate: day(4), clientNextStep: "Check the proofread letters" });
  await review(marcus, proof, "client_approve", { channel: "call" });
  await review(priya, proof, "client_withdraw", { comment: "Recorded on the wrong book. She has not answered about the proof yet." });
  await review(marcus, proof, "client_changes", { channel: "email", comment: "Restore the original spelling in the 1952 letters\nOne letter is dated twice", dueDate: day(6), clientNextStep: "Corrected proof" });

  await approveComplimentary(db, marcus, marigoldCover.id, { note: "Extra bookmark design as a thank-you." });
  await approveComplimentary(db, marcus, marigoldCover.id, { note: "Free social media banner." });
  const gifts = (await getRevisions(db, marcus, marigoldCover.id)).otherComplimentary;
  const banner = gifts.find((gift) => gift.note.startsWith("Free social"))!;
  await withdrawComplimentary(db, marcus, banner.id, { note: "The banner is part of a paid add-on after all." });
  await task(priya, marigold, "Collect final approval on the interior", marcus, day(3));
  await log(marcus, marigold, "call", 12, "Client is delighted with the cover.", { clientSafe: true });
  await log(priya, marigold, "note", 11, "Watch the revision count: she changes her mind late.");

  // ── Publishing: marketing bundle with publishing included ─────────────────
  const cookbook = await project(lucia, "Northern Table: A Winter Cookbook", "Cookery", you, marcus, { stage: "publishing" });
  const silver = await buy(marcus, cookbook, "marketing_silver_6m", 4800, 120);
  const included = await addPlan(db, marcus, cookbook.id, { planCode: "publishing_global", includedWithId: silver.id, startsOn: day(-120) });
  const cookbookKeywords = ["winter cooking", "comfort food", "italian", "baking", "soups", "seasonal", "family meals"];
  await brief(marcus, cookbook, "formatting_publishing", {
    status: "accepted",
    sentOn: day(-118),
    submittedOn: day(-100),
    answers: formattingAnswers({
      title: "Northern Table",
      subtitle: "A winter cookbook",
      author: "Lucia Ferraro",
      email: "lucia@example.com",
      category: "non_fiction",
      keywords: cookbookKeywords,
      categories: ["Cooking / Seasonal", "Cooking / Italian", "Cooking / Comfort Food"],
      description: "Eighty recipes for long evenings, from a kitchen that never quite cools.",
    }),
  });
  await brief(marcus, cookbook, "cover_design", {
    status: "accepted",
    sentOn: day(-118),
    submittedOn: day(-104),
    answers: coverAnswers({
      title: "Northern Table",
      subtitle: "A winter cookbook",
      author: "Lucia Ferraro",
      email: "lucia@example.com",
      category: "non_fiction",
      concept: "A table seen from above, steam rising, snow at the window edge.",
      about: "Winter recipes with the stories behind them.",
      keywords: cookbookKeywords,
    }),
  });
  await brief(marcus, cookbook, "editing_proofreading", { status: "accepted", sentOn: day(-118), submittedOn: day(-106), answers: editingAnswers("Lucia Ferraro", "lucia@example.com", 39_000, "Consistent measurements in grams and cups.") });
  await fillFromBrief(db, marcus, cookbook.id, "formatting_publishing");
  await saveBookDetails(db, marcus, cookbook.id, {
    isbnEbook: "979-0-000000-01-1",
    isbnPaperback: "979-0-000000-02-8",
    isbnHardcover: "979-0-000000-03-5",
    imprintName: "Hearthside Press (sample)",
    paperbackPriceCents: 2499,
    hardcoverPriceCents: 3499,
  });
  await handoff(marcus, cookbook, {
    manuscriptStatus: "final_approved",
    manuscriptWordCount: 39_000,
    manuscriptNotes: "Photographs supplied separately.",
    clientExpectations: "In shops before the holidays next year.",
    promises: ["Video trailer", "Monthly social media management"],
    futureRequirements: ["Italian edition"],
    welcomeCallAt: past(110, 10),
  });
  await confirmHandoff(db, you, cookbook.id);
  const cookCover = await add(marcus, cookbook, { type: "cover", status: "in_progress", waitingOn: "team", planId: included.id });
  await send(marcus, you, cookCover);
  await review(marcus, cookCover, "client_approve", { channel: "meeting", comment: "Approved on the spot." });
  const cookInterior = await add(marcus, cookbook, { type: "formatting", status: "in_progress", waitingOn: "team", planId: included.id });
  await send(marcus, you, cookInterior);
  await review(marcus, cookInterior, "client_approve", { channel: "email" });
  await add(marcus, cookbook, { type: "other", name: "Author Central page", status: "in_progress", waitingOn: "team", dueDate: day(0), clientNextStep: "Your Author Central page goes live" });
  const trailer = await add(marcus, cookbook, { type: "other", name: "Video trailer script", status: "in_progress", waitingOn: "team" });
  await send(marcus, you, trailer, { dueDate: day(7), clientNextStep: "Approve the trailer script" });
  // A cover through every step: returned, redone, passed all six checks, sent, changes asked for.
  const jacket = await add(marcus, cookbook, { type: "cover", name: "Hardcover jacket", status: "in_progress", waitingOn: "team", planId: included.id });
  await describe(marcus, jacket, { note: "Jacket with flaps, first pass.", fileUrl: file("northern/jacket-v1.pdf") });
  await review(marcus, jacket, "submit");
  await review(you, jacket, "return", { comment: "The spine title does not match the title page, and the back flap is still a draft." });
  await createVersion(db, marcus, jacket.id, { note: "Spine corrected and back flap finished.", fileUrl: file("northern/jacket-v2.pdf") });
  await changesRound(marcus, you, jacket, ["Warmer snow on the back panel", "Author name one size up"], "email", { dueDate: day(5), clientNextStep: "A revised jacket" });
  await createVersion(db, marcus, jacket.id, { note: "Warmer back panel.", fileUrl: file("northern/jacket-v3.pdf") });
  await tick(marcus, jacket, 1, 1);
  await add(marcus, cookbook, { type: "other", name: "Press release", waitingOn: "team", dueDate: day(21), ownerId: dana.id });
  await task(marcus, cookbook, "Upload files to the retail platforms", you, day(4));
  await task(marcus, cookbook, "Draft the launch calendar", marcus, day(10));
  await log(marcus, cookbook, "call", 15, "Planned the launch for early spring.", { clientSafe: true });
  await log(you, cookbook, "note", 2, "Platform upload needs the final spine width first.");

  // ── Published, still being marketed ───────────────────────────────────────
  const river = await project(hannah, "Where the River Remembers", "Literary fiction", dana, marcus, { stage: "published" });
  const gold = await buy(marcus, river, "marketing_gold_12m", 7200, 150);
  await addPlan(db, marcus, river.id, { planCode: "publishing_nationwide", includedWithId: gold.id, startsOn: day(-150) });
  const launch = await add(dana, river, { type: "other", name: "Launch announcement", status: "in_progress", waitingOn: "team" });
  await send(dana, dana, launch);
  await review(marcus, launch, "client_approve", { channel: "email" });
  await add(dana, river, { type: "other", name: "Monthly sales report", status: "in_progress", waitingOn: "team", dueDate: day(20), clientNextStep: "Next sales report" });
  const campaign = await add(dana, river, { type: "other", name: "Bestseller campaign plan", status: "in_progress", waitingOn: "team", dueDate: day(11) });
  await review(dana, campaign, "submit");
  await task(dana, river, "Pull last month’s sales figures", dana, day(5));
  await log(marcus, river, "email", 6, "Sent the monthly sales report.", { clientSafe: true });
  await log(dana, river, "note", 5, "Sales dipped after the first fortnight. Revisit keywords.");

  // ── Completed ─────────────────────────────────────────────────────────────
  const orbit = await project(owen, "Orbit of Small Things", "Science fiction", you, marcus, { stage: "published" });
  const orbitPlan = await buy(marcus, orbit, "publishing_kickstarter", 699, 210);
  await brief(marcus, orbit, "cover_design", {
    status: "accepted",
    sentOn: day(-208),
    submittedOn: day(-200),
    answers: coverAnswers({
      title: "Orbit of Small Things",
      author: "O. Callaghan",
      email: "owen@example.com",
      category: "fiction",
      concept: "A single teacup in low orbit above a blue planet.",
      about: "A station crew keeps ordinary rituals as home goes quiet.",
      keywords: ["science fiction", "space station", "quiet", "ritual", "isolation", "hope", "crew"],
    }),
  });
  await handoff(marcus, orbit, {
    manuscriptStatus: "final_approved",
    manuscriptWordCount: 67_000,
    clientExpectations: "A clean, simple launch.",
    promises: [],
    futureRequirements: [],
    welcomeCallAt: past(205, 12),
  });
  await confirmHandoff(db, marcus, orbit.id);
  await fillFromBrief(db, marcus, orbit.id, "cover_design");
  await saveBookDetails(db, marcus, orbit.id, {
    description: "A station crew keeps ordinary rituals as home goes quiet.",
    publishingCategories: ["Fiction / Science Fiction"],
    formats: ["ebook", "paperback"],
    platforms: ["amazon_kdp", "kobo", "barnes_noble"],
    isbnEbook: "979-0-000000-04-2",
    isbnPaperback: "979-0-000000-05-9",
    ebookPriceCents: 399,
    paperbackPriceCents: 1399,
    ownsPublishingRights: true,
  });
  for (const type of ["cover", "formatting", "proofreading"] as const) {
    const d = await add(marcus, orbit, { type, status: "in_progress", waitingOn: "team" });
    await send(marcus, you, d);
    await review(marcus, d, "client_approve", { channel: "email" });
  }
  await task(marcus, orbit, "Send the final files archive", you, day(-60), "completed");
  await log(marcus, orbit, "email", 70, "Congratulated the author on publication.", { clientSafe: true });

  // ── Cancelled ─────────────────────────────────────────────────────────────
  const boats = await project(eleanor, "Paper Boats at Dusk", "Children’s picture book", dana, marcus);
  const boatsPlan = await buy(marcus, boats, "publishing_kickstarter", 699, 44);
  const dropped = await add(dana, boats, { type: "illustrations", waitingOn: "nobody" });
  await setDeliverableArchived(db, dana, dropped.id, { archived: true });
  await log(marcus, boats, "call", 30, "Author decided to postpone this book indefinitely.", { clientSafe: true });
  await log(marcus, boats, "note", 29, "Refund of the unused balance is with accounts.");

  await seedDemoHealth(db, you);
  await seedDemoTeam(db, you, password);
  await seedDemoProjectDetails(db, you);
  await seedDemoTaskCards(db);
  await seedDemoBoards(db);
  await seedDemoCallPrep(db, you);
  await seedDemoAgent(db, you);
  await seedDemoComments(db, you);
  await seedDemoFiles(db);
  await seedDemoLeads(db);
  await seedDemoFinishing(db, you);
  // Closed last, so that their history ends with the closing.
  await updatePlan(db, marcus, orbitPlan.id, { status: "completed" });
  await updateProject(db, you, orbit.id, { state: "completed" });
  await updatePlan(db, marcus, boatsPlan.id, { status: "cancelled" });
  await updateProject(db, you, boats.id, { state: "cancelled" });
  await updateStaff(db, you, sam.id, { isActive: false });
}

/**
 * The departments: heads, their people and a few tasks in their hands. Separate,
 * so that older demo data can be given them. Returns false, having done nothing,
 * if there is no demo data or the team is already there.
 */
export async function seedDemoTeam(db: Db, you: StaffDto, password: string) {
  return db.transaction(async (tx) => {
    const priya = await findStaffByEmail(tx, DEMO_STAFF.priya.email);
    const marcus = await findStaffByEmail(tx, DEMO_STAFF.marcus.email);
    if (!priya || !marcus || (await findStaffByEmail(tx, DEMO_TEAM.helena.email))) return false;

    const team: Record<string, StaffDto> = {};
    for (const [key, { head, ...member }] of Object.entries(DEMO_TEAM)) {
      team[key] = await insertStaff(tx, {
        ...member,
        password,
        ...(head ? { reportsToId: team[head].id } : {}),
      });
    }
    await updateStaff(tx, you, marcus.id, { reportsToId: team.grace.id });

    const { day, task } = tools(tx);
    const projects = await listProjects(tx);
    const book = (title: string) => projects.find((p) => p.bookTitle === title);
    const work = [
      ["Beneath the Banyan", "Copyedit chapters four to six", team.leo, 3],
      ["Beneath the Banyan", "Check the spine lettering on the cover", team.ivy, 0],
      ["Salt and Cedar", "Draft the author website outline", team.mina, 6],
      ["Northern Table: A Winter Cookbook", "Plan the interior layout", team.noah, -1],
    ] as const;
    for (const [title, what, who, due] of work) {
      const project = book(title);
      if (project) await task(priya, project, what, who, day(due));
    }
    return true;
  });
}

/**
 * A full board on one book and a few cards on another: every stage, descriptions,
 * members and related deliverables. Separate, so that older demo data can be
 * given them. Returns false, having done nothing, if there are no demo books or
 * departments, or the cards are already there.
 */
export async function seedDemoTaskCards(db: Db) {
  return db.transaction(async (tx) => {
    const staff = await listStaff(tx);
    const byEmail = (email: string) => staff.find((s) => s.email === email && s.isActive);
    const priya = byEmail(DEMO_STAFF.priya.email);
    const marcus = byEmail(DEMO_STAFF.marcus.email);
    const team = Object.fromEntries(
      Object.entries(DEMO_TEAM).map(([key, member]) => [key, byEmail(member.email)]),
    ) as Record<keyof typeof DEMO_TEAM, StaffDto | undefined>;
    const { nora, felix, mina, arjun, leo, ivy } = team;
    if (!priya || !marcus || !nora || !felix || !mina || !arjun || !leo || !ivy) return false;

    const projects = await listProjects(tx);
    const banyan = projects.find((p) => p.bookTitle === "Beneath the Banyan");
    const cedar = projects.find((p) => p.bookTitle === "Salt and Cedar");
    if (!banyan || !cedar) return false;
    const first = "Typeset the sample chapter";
    if ((await listProjectTasks(tx, priya, banyan.id)).some((t) => t.title === first)) return false;

    const { day, task } = tools(tx);
    const related = (await getCardOptions(tx, priya, banyan.id)).clientTasks;
    const about = (word: string) =>
      related.find((d) => d.title.toLowerCase().includes(word))?.id;

    await task(priya, banyan, first, felix, day(4), "in_progress", {
      description:
        "Set chapter one in the 6 x 9 template so the author can judge the type.\nUse the serif from the cover.",
      priority: "high",
      estimatedHours: 6,
      startDate: day(-2),
      memberIds: [ivy.id],
    });
    await task(priya, banyan, "Draft the back cover copy", nora, day(8), "todo", {
      description: "Two short paragraphs and a one-line biography. The author has the final say.",
      estimatedHours: 3,
      memberIds: [leo.id],
      relatedTaskId: about("cover"),
    });
    await task(priya, banyan, "Proofread the revised chapter openers", nora, day(0), "review", {
      priority: "urgent",
      estimatedHours: 2.5,
      startDate: day(-3),
      memberIds: [leo.id],
      relatedTaskId: about("editorial"),
    });
    await task(marcus, banyan, "Confirm the author photo choice", marcus, day(-1), "waiting", {
      description: "Three photos were sent. Waiting to hear which one the author prefers.",
      estimatedHours: 0.5,
      memberIds: [ivy.id],
    });
    // Finished work on something the client has not approved: the card says nothing about that.
    await task(priya, banyan, "Prepare the print-ready cover file", ivy, day(-5), "completed", {
      description: "Bleed and spine checked against the printer's template.",
      priority: "high",
      estimatedHours: 4,
      startDate: day(-8),
      memberIds: [felix.id],
      relatedTaskId: about("cover"),
    });
    await task(priya, banyan, "Mock up a gift box edition", felix, null, "on_hold", {
      description: "Paused until the author decides whether to order one.",
      priority: "low",
      estimatedHours: 5,
    });
    await task(priya, banyan, "Commission a second map illustration", ivy, day(12), "cancelled", {
      priority: "low",
      estimatedHours: 8,
    });

    await task(marcus, cedar, "Choose the website template", arjun, day(5), "in_progress", {
      description: "Two or three options that suit a quiet literary debut.",
      estimatedHours: 2,
      memberIds: [mina.id],
    });
    await task(priya, cedar, "Collect cover mood references", felix, day(9), "todo", {
      priority: "low",
      estimatedHours: 1.5,
      memberIds: [ivy.id],
    });
    return true;
  });
}

type Who = keyof typeof DEMO_TEAM | "priya" | "dana" | "marcus";
type BoardCard = {
  title: string;
  owner: Who;
  stage: TaskStage;
  priority: TaskPriority;
  hours: number;
  /** Start and end, in days from today. */
  dates: [number | null, number | null];
  members?: Who[];
  /** A word from the related deliverable's name. */
  about?: string;
  description?: string;
};

const card = (
  title: string,
  owner: Who,
  stage: TaskStage,
  priority: TaskPriority,
  hours: number,
  dates: [number | null, number | null],
  extra: Pick<BoardCard, "members" | "about" | "description"> = {},
): BoardCard => ({ title, owner, stage, priority, hours, dates, ...extra });

/** The departments' work, book by book. Beneath the Banyan has its board already. */
const BOARDS: Record<string, BoardCard[]> = {
  "Salt and Cedar": [
    card("Edit the first three chapters", "nora", "review", "high", 12, [-6, 2], {
      members: ["leo"],
      about: "editorial",
      description: "Line edit, keeping the author's short sentences.",
    }),
    card("Gather photographs of the boathouse", "felix", "waiting", "medium", 0.5, [-4, 3], {
      members: ["ivy"],
      about: "cover",
      description: "The author promised a handful from last summer.",
    }),
    card("Register the author’s web address", "arjun", "completed", "medium", 1, [-7, -5], { members: ["mina"] }),
    card("Estimate an audiobook edition", "priya", "on_hold", "low", 2, [null, 30]),
    card("Order a physical mood board", "felix", "cancelled", "low", 3, [-8, -2]),
  ],
  "The Clockwork Harbor": [
    card("Redraw the gull in chapter four", "felix", "in_progress", "high", 3, [-1, 2], {
      members: ["ivy"],
      about: "openers",
      description: "Two legs this time, and the same line weight as chapter two.",
    }),
    card("Letter the fold-out map", "felix", "review", "urgent", 6, [-4, 1], { members: ["ivy"], about: "map" }),
    card("Storyboard a ten-second harbour animation", "yuki", "todo", "low", 8, [6, 20], { members: ["ada"] }),
    card("Confirm the map paper with the printer", "chloe", "waiting", "medium", 1.5, [-3, 4], {
      members: ["noah"],
      about: "map",
    }),
    card("Scan the ink originals", "ivy", "completed", "medium", 2, [-14, -10]),
    card("Try the openers in colour", "felix", "cancelled", "low", 10, [-12, null]),
    card("Draw the second batch of openers", "felix", "on_hold", "medium", 9, [null, 15], {
      members: ["ivy"],
      about: "openers",
    }),
  ],
  "Northern Table: A Winter Cookbook": [
    card("Set up the retail platform listings", "chloe", "in_progress", "high", 5, [-2, 5], { members: ["noah"] }),
    card("Proof the recipe measurements", "nora", "review", "medium", 4, [-3, 1], { members: ["leo"] }),
    card("Cut the trailer animatic", "yuki", "todo", "medium", 12, [3, 14], { members: ["ada"], about: "trailer" }),
    card("Agree the social media calendar with the author", "daniel", "waiting", "medium", 1, [-5, 2]),
    card("Write the launch press list", "daniel", "completed", "medium", 3, [-12, -6]),
    card("Retouch the winter photographs", "felix", "on_hold", "low", 6, [null, 25], { members: ["ivy"] }),
    card("Print a recipe card sampler", "marcus", "cancelled", "low", 2, [-20, -10]),
    card("Redesign the hardcover jacket", "felix", "completed", "high", 7, [-9, -2], {
      members: ["ivy"],
      about: "jacket",
      description: "The design work only. The author still has changes to see.",
    }),
  ],
  "The Cartographer’s Apprentice": [
    card("Draft chapters 13 to 15", "nora", "in_progress", "high", 18, [-5, 8], { members: ["leo"], about: "chapters 7" }),
    card("Check the old harbour spellings", "leo", "todo", "medium", 3, [1, 6]),
    card("Agree the outline with the author", "nora", "completed", "medium", 4, [-45, -38]),
    card("Sketch an endpaper map", "felix", "on_hold", "low", 5, [null, null]),
  ],
  "A Field Guide to Quiet Mornings": [
    card("Move page numbers to the outer edge", "chloe", "in_progress", "medium", 1.5, [-2, 0], {
      members: ["noah"],
      about: "interior",
    }),
    card("Fix the widow on page 41", "noah", "review", "medium", 0.5, [-1, 1], { about: "interior" }),
    card("Hold the third cover direction until pricing is agreed", "felix", "on_hold", "high", 6, [-5, 3], {
      about: "cover",
    }),
  ],
  "Small Hours": [
    card("Check line breaks against the author’s order", "nora", "in_progress", "high", 3, [-3, 1], {
      members: ["leo"],
      about: "proofreading",
    }),
    card("Reflow the new section order", "chloe", "todo", "medium", 4, [0, 6], { members: ["noah"], about: "formatting" }),
  ],
  "Letters to Marigold": [
    card("Restore the 1952 spellings", "nora", "in_progress", "urgent", 2, [-1, 3], { members: ["leo"], about: "proofreading" }),
    card("Package the final interior files", "noah", "waiting", "medium", 1.5, [-2, 5], { about: "formatting" }),
    card("Design the thank-you bookmark", "felix", "completed", "low", 2, [-20, -14], { members: ["ivy"] }),
  ],
  "Where the River Remembers": [
    card("Refresh the author website for the campaign", "arjun", "in_progress", "medium", 6, [-4, 7], { members: ["mina"] }),
    card("Research the campaign audience", "daniel", "review", "medium", 5, [-6, 2], { about: "campaign" }),
    card("Revisit the retail keywords", "chloe", "todo", "high", 2, [2, 8], { members: ["noah"] }),
    card("Schedule the launch week posts", "daniel", "completed", "medium", 4, [-60, -50]),
  ],
  "The Lighthouse Keeper’s Daughter": [
    card("Pass on the sales call notes", "bianca", "completed", "low", 0.5, [-6, -5]),
    card("Prepare the editorial review template", "nora", "todo", "low", 1, [3, 10], { about: "editorial" }),
  ],
  "The Orchard Almanac": [
    card("Send the welcome pack to Colette", "marcus", "completed", "medium", 0.5, [-3, -2]),
    card("Assign a cover designer", "felix", "todo", "medium", 0.5, [1, 4]),
    card("Collect the signed sketch permissions", "priya", "waiting", "medium", 0.5, [-1, 6]),
    card("Note the author’s interest for a follow-up", "omar", "todo", "low", 0.5, [null, 20], { members: ["bianca"] }),
  ],
  "The Winter Ledger": [
    card("Typeset the local history chapters", "chloe", "on_hold", "medium", 14, [-30, 20], {
      members: ["noah"],
      about: "formatting",
    }),
    card("Collect picture permissions", "priya", "waiting", "high", 3, [-25, -4]),
    card("Scan the society’s archive photographs", "felix", "completed", "medium", 5, [-50, -35], { members: ["ivy"] }),
    card("Order a proof for the committee", "priya", "cancelled", "low", 1, [-28, -20]),
  ],
  "Orbit of Small Things": [
    card("Proofread the final files", "nora", "completed", "high", 6, [-80, -72], { members: ["leo"] }),
    card("Build the author landing page", "arjun", "completed", "medium", 8, [-90, -68], { members: ["mina"] }),
    card("Make a short orbit animation", "yuki", "cancelled", "low", 10, [-100, null], { members: ["ada"] }),
  ],
  "Paper Boats at Dusk": [
    card("Sketch the first spreads", "felix", "cancelled", "medium", 8, [-42, -20], { members: ["ada"] }),
    card("Record the postponement and close the brief", "dana", "completed", "medium", 0.5, [-30, -29]),
  ],
};

/**
 * Cards on the other books, in the hands of the department heads and their
 * people. Separate, so that older demo data can be given them. Returns false,
 * having done nothing, if there are no demo books or departments, or the cards
 * are already there.
 */
export async function seedDemoBoards(db: Db) {
  return db.transaction(async (tx) => {
    const staff = await listStaff(tx);
    const emails: Record<Who, string> = {
      ...(Object.fromEntries(
        Object.entries(DEMO_TEAM).map(([key, member]) => [key, member.email]),
      ) as Record<keyof typeof DEMO_TEAM, string>),
      priya: DEMO_STAFF.priya.email,
      dana: DEMO_STAFF.dana.email,
      marcus: DEMO_STAFF.marcus.email,
    };
    const find = (who: Who) => staff.find((s) => s.email === emails[who] && s.isActive);
    const needed = Object.values(BOARDS)
      .flat()
      .flatMap((c) => [c.owner, ...(c.members ?? [])]);
    const priya = find("priya");
    if (!priya || !needed.every(find)) return false;

    const projects = await listProjects(tx);
    const books = Object.entries(BOARDS).flatMap(([title, cards]) => {
      const project = projects.find((p) => p.bookTitle === title);
      return project ? [{ project, cards }] : [];
    });
    if (books.length === 0) return false;
    for (const { project, cards } of books) {
      const there = (await listProjectTasks(tx, priya, project.id)).map((t) => t.title);
      if (cards.some((c) => there.includes(c.title))) return false;
    }

    const { day, task } = tools(tx);
    const on = (offset: number | null) => (offset === null ? null : day(offset));
    for (const { project, cards } of books) {
      const related = (await getCardOptions(tx, priya, project.id)).clientTasks;
      for (const c of cards) {
        const [start, end] = c.dates;
        await task(priya, project, c.title, find(c.owner)!, on(end), c.stage, {
          priority: c.priority,
          estimatedHours: c.hours,
          ...(start === null ? {} : { startDate: day(start) }),
          memberIds: (c.members ?? []).map((who) => find(who)!.id),
          relatedTaskId: c.about
            ? related.find((d) => d.title.toLowerCase().includes(c.about!))?.id
            : undefined,
          description: c.description,
        });
      }
    }
    return true;
  });
}

/** A stretch of a demo comment: plain words, bold words, or someone mentioned. */
type Said = string | { bold: string } | { mention: Who | "you" };

/** Who says what on which card. Each list is one paragraph. */
const COMMENTS: [book: string, card: string, by: Who | "you", ...paragraphs: Said[][]][] = [
  [
    "Beneath the Banyan",
    "Typeset the sample chapter",
    "priya",
    [{ mention: "ivy" }, " could you try the chapter opening with ", { bold: "more space above the title" }, "?"],
  ],
  [
    "Beneath the Banyan",
    "Typeset the sample chapter",
    "felix",
    ["Agreed. I will set two versions so the author can compare."],
  ],
  [
    "The Clockwork Harbor",
    "Redraw the gull in chapter four",
    "felix",
    [{ mention: "you" }, " the new gull is nearly done. Same line weight as chapter two."],
  ],
  [
    "The Clockwork Harbor",
    "Letter the fold-out map",
    "felix",
    [{ mention: "ivy" }, " the street names need one more pass at print size."],
  ],
  [
    "Northern Table: A Winter Cookbook",
    "Set up the retail platform listings",
    "chloe",
    ["Descriptions are in. Waiting on the final spine width before the print listing."],
  ],
];

/**
 * A few comments on the demo cards, some calling on people. Separate, so that
 * older demo data can be given them. Returns false, having done nothing, if there
 * are no demo cards or departments, or anything has been commented on.
 */
export async function seedDemoComments(db: Db, you: StaffDto) {
  return db.transaction(async (tx) => {
    if ((await tx.select({ id: comments.id }).from(comments).limit(1)).length > 0) return false;
    return postComments(tx, you, COMMENTS);
  });
}

const demoEmail = (who: Who) =>
  who in DEMO_TEAM
    ? DEMO_TEAM[who as keyof typeof DEMO_TEAM].email
    : DEMO_STAFF[who as keyof typeof DEMO_STAFF].email;

/** Writes the listed comments, passing over any whose card or author is not there. */
async function postComments(db: Db, you: StaffDto, list: typeof COMMENTS) {
  const staff = await listStaff(db);
  const find = (who: Who | "you") =>
    who === "you" ? you : staff.find((s) => s.email === demoEmail(who) && s.isActive);
  const projects = await listProjects(db);

  let added = false;
  for (const [book, title, by, ...paragraphs] of list) {
    const project = projects.find((p) => p.bookTitle === book);
    const author = find(by);
    if (!project || !author) continue;
    const found = (await listProjectTasks(db, you, project.id)).find((t) => t.title === title);
    if (!found) continue;
    const body = textComment(
      ...paragraphs.map((parts) =>
        parts.map((part): InlineNode => {
          if (typeof part === "string") return { type: "text", text: part };
          if ("bold" in part) return { type: "text", text: part.bold, marks: [{ type: "bold" }] };
          const person = find(part.mention)!;
          return { type: "mention", attrs: { id: person.id, label: person.name } };
        }),
      ),
    );
    await addComment(db, author, found.id, { body });
    added = true;
  }
  return added;
}

/** A one-page PDF saying one line, small enough to make up on the spot. */
function samplePdf(line: string) {
  const text = `BT /F1 16 Tf 60 760 Td (${line.replace(/[()\\]/g, "")}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const at = pdf.length;
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(at).padStart(10, "0")} 00000 n \n`;
  });
  const table = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return pdf;
}

/** Which made-up file goes on which card, and whether with that person's comment. */
const FILES: [book: string, card: string, by: Who, name: string, line: string, onComment: boolean][] = [
  ["Beneath the Banyan", "Typeset the sample chapter", "felix", "chapter-one-sample.pdf", "Sample chapter, first setting", false],
  ["Beneath the Banyan", "Typeset the sample chapter", "ivy", "title-spacing-notes.txt", "Two settings: title 24 pt and 48 pt from the top.", false],
  ["The Clockwork Harbor", "Letter the fold-out map", "felix", "map-lettering-proof.pdf", "Fold-out map, lettering proof", true],
  ["The Clockwork Harbor", "Letter the fold-out map", "ivy", "street-names.csv", "street,size\nQuay Lane,7pt\nTide Walk,7pt", false],
  ["Northern Table: A Winter Cookbook", "Set up the retail platform listings", "noah", "listing-descriptions.txt", "Short and long descriptions for the retail listings.", false],
];

/**
 * A few made-up files on the demo cards. Separate, so that older demo data can be
 * given them. Returns false, having done nothing, if there are no demo cards or
 * departments, or there are files already.
 */
export async function seedDemoFiles(db: Db) {
  return db.transaction(async (tx) => {
    if ((await tx.select({ id: attachments.id }).from(attachments).limit(1)).length > 0) return false;
    return addFiles(tx, FILES);
  });
}

/** Adds the listed files, passing over any whose card or uploader is not there. */
async function addFiles(db: Db, list: typeof FILES) {
  const staff = await listStaff(db);
  const projects = await listProjects(db);

  let added = false;
  for (const [book, title, by, name, line, onComment] of list) {
    const person = staff.find((s) => s.email === demoEmail(by) && s.isActive);
    const project = projects.find((p) => p.bookTitle === book);
    if (!person || !project) continue;
    // A department's person may not be on a book that an older demo left them off.
    if (!(await isProjectMember(db, project.id, person.id))) continue;
    const found = (await listProjectTasks(db, person, project.id)).find((t) => t.title === title);
    if (!found) continue;
    const comment = onComment
      ? (await db.select().from(comments).where(eq(comments.taskId, found.id))).find(
          (c) => c.authorId === person.id,
        )
      : undefined;
    const content = name.endsWith(".pdf") ? samplePdf(line) : `${line}\n`;
    await addAttachment(db, person, found.id, {
      name,
      bytes: new TextEncoder().encode(content),
      commentId: comment?.id,
    });
    added = true;
  }
  return added;
}

// What the last round adds, so that every sign-in and most books have something to show.

/** For the books that had no description. */
const MORE_DESCRIPTIONS: Record<string, string> = {
  "The Cartographer’s Apprentice": "A ghostwritten historical adventure, drafted a few chapters at a time and approved by the author.",
  "A Field Guide to Quiet Mornings": "Short essays on slow mornings. The interior and cover are being finished.",
  "Small Hours": "A first poetry collection. The order of the sections matters to the author.",
  "Letters to Marigold": "A romance told in letters, which keeps its 1952 spellings.",
  "Where the River Remembers": "A published novel, now in its marketing campaign.",
  "Orbit of Small Things": "A short science fiction novel, published and closed.",
  "Paper Boats at Dusk": "A picture book the author postponed, and then cancelled.",
};

type Extra = {
  book: string;
  title: string;
  owner: Who;
  stage: TaskStage;
  priority: TaskPriority;
  hours: number;
  due: number;
};

/** Cards for the roles that had none. */
const EXTRA_CARDS: Extra[] = [
  { book: "Northern Table: A Winter Cookbook", title: "Confirm a second proofreader for launch week", owner: "samira", stage: "todo", priority: "medium", hours: 1, due: 4 },
  { book: "Where the River Remembers", title: "Fix the sign-up form on the author website", owner: "tomas", stage: "in_progress", priority: "high", hours: 2, due: 2 },
  { book: "Where the River Remembers", title: "Prepare notes for the quarterly account review", owner: "grace", stage: "todo", priority: "medium", hours: 1, due: 9 },
  { book: "The Winter Ledger", title: "Agree how long to hold the book for permissions", owner: "helena", stage: "waiting", priority: "medium", hours: 0.5, due: 6 },
];

const MORE_COMMENTS: typeof COMMENTS = [
  ["Salt and Cedar", "Choose the website template", "arjun", ["Two templates are shortlisted. ", { mention: "mina" }, " could you set up both with the sample chapter?"]],
  ["Salt and Cedar", "Edit the first three chapters", "nora", [{ mention: "leo" }, " my notes are on chapter one. Please check the ", { bold: "dialogue punctuation" }, " in the other two."]],
  ["The Cartographer’s Apprentice", "Draft chapters 13 to 15", "nora", [{ mention: "you" }, " chapter 13 is drafted. The next two follow this week."]],
  ["A Field Guide to Quiet Mornings", "Move page numbers to the outer edge", "chloe", [{ mention: "noah" }, " please carry the change through the front matter too."]],
  ["The Lighthouse Keeper’s Daughter", "Pass on the sales call notes", "bianca", [{ mention: "marcus" }, " notes passed on. The author would rather be called in the morning."]],
  ["Where the River Remembers", "Research the campaign audience", "daniel", [{ mention: "dana" }, " the audience summary is ready for you to read."]],
  ["Where the River Remembers", "Fix the sign-up form on the author website", "dana", [{ mention: "tomas" }, " the form shows an error when the name has an accent."]],
  ["Northern Table: A Winter Cookbook", "Confirm a second proofreader for launch week", "priya", [{ mention: "samira" }, " who could be free that week?"]],
];

const MORE_FILES: typeof FILES = [
  ["Salt and Cedar", "Choose the website template", "arjun", "template-shortlist.txt", "Two templates: one with a journal page, one without.", false],
  ["Salt and Cedar", "Edit the first three chapters", "nora", "editing-notes.txt", "Chapter one: tighten the opening. Chapters two and three: dialogue punctuation.", false],
  ["The Cartographer’s Apprentice", "Draft chapters 13 to 15", "nora", "chapter-13-outline.txt", "The harbour, the argument, the missing chart.", false],
  ["A Field Guide to Quiet Mornings", "Fix the widow on page 41", "noah", "page-41-proof.pdf", "Page 41, after the fix", false],
  ["Where the River Remembers", "Research the campaign audience", "daniel", "audience-summary.pdf", "Campaign audience, summary", true],
];

// A lead handed on, paid and now a book; and one closed too early and reopened.
const PAID_BOOK = { name: "Samuel Adeyemi", email: "samuel@example.com", book: "Thirty Years in the Galley" };
const REOPENED = { name: "Greta Holm", email: "greta@example.com" };

/**
 * The last round: descriptions, cards for every role, more talk and files, and
 * leads that show the whole way to a project. Separate, so that older demo data
 * can be given them. Returns false, having done nothing, if the people or books
 * are not there or this has been added already.
 */
export async function seedDemoFinishing(db: Db, you: StaffDto) {
  return db.transaction(async (tx) => {
    const staff = await listStaff(tx);
    const find = (who: Who) => staff.find((s) => s.email === demoEmail(who) && s.isActive);
    const needed: Who[] = [
      "priya", "marcus", "dana", "omar", "bianca", "grace", "helena", "tomas", "samira",
      "nora", "arjun", "mina", "leo", "chloe", "noah", "daniel",
    ];
    if (!needed.every(find)) return false;
    const [priya, marcus, omar, bianca] = (["priya", "marcus", "omar", "bianca"] as const).map(
      (who) => find(who)!,
    );
    const leads = await listLeads(tx, priya);
    const projects = await listProjects(tx);
    if (leads.some((lead) => lead.email === PAID_BOOK.email) || projects.length === 0) return false;
    const { day, task } = tools(tx);

    for (const project of projects) {
      const description = MORE_DESCRIPTIONS[project.bookTitle];
      if (description && !project.description) await updateProject(tx, you, project.id, { description });
    }

    for (const card of EXTRA_CARDS) {
      const project = projects.find((p) => p.bookTitle === card.book);
      if (!project) continue;
      await task(priya, project, card.title, find(card.owner)!, day(card.due), card.stage, {
        priority: card.priority,
        estimatedHours: card.hours,
      });
    }

    const sold = await createLead(tx, omar, {
      name: PAID_BOOK.name,
      email: PAID_BOOK.email,
      phone: "+1 202 555 0137",
      preferredChannel: "Phone call",
      timeZone: "America/New_York",
    });
    await updateLead(tx, omar, sold.id, { ownerId: bianca.id });
    await updateLead(tx, bianca, sold.id, {
      notes: "Memoir about thirty years as a ship’s cook. Evenings are best for calls.",
    });
    await closeLead(tx, bianca, sold.id);
    const book = await createProject(tx, priya, {
      clientId: sold.id,
      bookTitle: PAID_BOOK.book,
      genre: "Memoir",
      pmId: priya.id,
      amId: marcus.id,
      icon: "compass",
      color: "brown",
      tags: ["Memoir", "Debut"],
      startDate: day(-1),
      endDate: day(180),
      estimatedHours: 70,
      budgetCents: 180_000,
      description: "A ship’s cook looks back on thirty years at sea, with a few recipes.",
    });
    await addPlan(tx, marcus, book.id, {
      planCode: "publishing_kickstarter",
      agreedPriceCents: 64_900,
      startsOn: day(-1),
    });
    await saveHandoff(tx, marcus, book.id, {
      manuscriptStatus: "complete_unedited",
      manuscriptWordCount: 52_000,
      clientExpectations: "A paperback to give to former crewmates.",
    });
    await task(priya, book, "Introduce the author to the project manager", bianca, day(-1), "completed", {
      priority: "medium",
      estimatedHours: 0.5,
    });
    await task(priya, book, "Book the welcome call", priya, day(2), "todo", {
      priority: "high",
      estimatedHours: 0.5,
    });

    const early = await createLead(tx, bianca, {
      name: REOPENED.name,
      email: REOPENED.email,
      phone: "+1 202 555 0138",
      preferredChannel: "Email",
      timeZone: "America/Denver",
    });
    await closeLead(tx, bianca, early.id);
    await reopenLead(tx, you, early.id);
    await updateLead(tx, bianca, early.id, {
      notes: "Closed too early: they had not paid yet. Follow up next week.",
    });
    const unowned = leads.find((l) => l.email === "mateus@example.com" && l.status === "open" && !l.ownerId);
    if (unowned) await updateLead(tx, priya, unowned.id, { ownerId: marcus.id });

    await postComments(tx, you, MORE_COMMENTS);
    await addFiles(tx, MORE_FILES);
    return true;
  });
}

// Name, email, the person who added them, and what was noted.
const LEADS = [
  ["Priscilla Vane", "priscilla@example.com", "bianca", "Wants a family history written from her recordings. Asked what editing would add."],
  ["Kwame Asante", "kwame@example.com", "bianca", "Has a finished business book. Comparing publishing packages."],
  ["Ingrid Solberg", "ingrid@example.com", "omar", "Referred by a friend. Call back after the holidays."],
  ["Mateus Ferreira", "mateus@example.com", "marcus", "Illustrated children’s book. Sketches still to come."],
  ["Dolores Quinn", "dolores@example.com", "priya", "Asked by email about cover design only."],
] as const;
/** Paid, with no project made for them yet. */
const NEWLY_PAID = ["Anika Rahman", "anika@example.com", "bianca"] as const;

/**
 * Open leads in several hands, and one just closed. Separate, so that older demo
 * data can be given them. Returns false, having done nothing, if the people are
 * not there or the leads already are.
 */
export async function seedDemoLeads(db: Db) {
  return db.transaction(async (tx) => {
    const found = {
      priya: await findStaffByEmail(tx, DEMO_STAFF.priya.email),
      marcus: await findStaffByEmail(tx, DEMO_STAFF.marcus.email),
      omar: await findStaffByEmail(tx, DEMO_TEAM.omar.email),
      bianca: await findStaffByEmail(tx, DEMO_TEAM.bianca.email),
    };
    const { priya, marcus, omar, bianca } = found;
    if (!priya || !marcus || !omar || !bianca) return false;
    const people = { priya, marcus, omar, bianca };
    const there = await listLeads(tx, priya);
    if (there.some((lead) => lead.email === LEADS[0][1])) return false;

    let n = 31;
    const add = (name: string, email: string, by: keyof typeof people, notes?: string) =>
      createLead(tx, people[by], {
        name,
        email,
        notes,
        phone: `+1 202 555 01${n++}`,
        preferredChannel: "Phone call",
        timeZone: "America/Chicago",
      });
    for (const [name, email, by, notes] of LEADS) await add(name, email, by, notes);
    const paid = await add(...NEWLY_PAID);
    await closeLead(tx, people[NEWLY_PAID[2]], paid.id);
    return true;
  });
}

/**
 * Pictures, tags, dates, budgets and extra account managers on the demo books.
 * Separate, so that older demo data can be given them. Returns false, having done
 * nothing, if there are no demo books or any of them already has some.
 */
export async function seedDemoProjectDetails(db: Db, you: StaffDto) {
  return db.transaction(async (tx) => {
    const grace = await findStaffByEmail(tx, DEMO_TEAM.grace.email);
    const priya = await findStaffByEmail(tx, DEMO_STAFF.priya.email);
    if (!grace?.isActive || !priya?.isActive) return false;
    const { day } = tools(tx);

    // Title, picture, colour, tags, start and end in days from today, hours, budget in dollars.
    const details = [
      ["The Lighthouse Keeper’s Daughter", "compass", "teal", ["Historical", "Gift edition"], -6, 150, 60, 1_200, "A hardcover the author means to give to family in the spring."],
      ["Salt and Cedar", "leaf", "brown", ["Literary", "Debut"], -14, 120, 90, 2_400, "Debut novel. The author wants a quiet, textured cover and an author website."],
      ["Beneath the Banyan", "mountain", "violet", ["Family saga", "Priority"], -48, 75, 140, 3_800, "Three sisters, told across forty years. Editing and cover run side by side."],
      ["The Clockwork Harbor", "sparkles", "blue", ["Middle grade", "Illustrated"], -62, 60, 180, 5_200, "Illustrated middle grade fantasy with a fold-out map."],
      ["The Cartographer’s Apprentice", "globe", "slate", ["Ghostwriting", "Historical"], -90, 110, 260, 9_500, null],
      ["The Winter Ledger", "school", "slate", ["Local history", "Society client"], -75, 90, 110, 2_900, "A local history for the heritage society, paused while they gather permissions."],
      ["A Field Guide to Quiet Mornings", "moon", "plum", ["Wellbeing", "Non-fiction"], -120, 14, 95, 2_700, null],
      ["Small Hours", "feather", "violet", ["Poetry"], -100, 21, 40, 900, null],
      ["Letters to Marigold", "heart", "plum", ["Romance"], -130, 30, 70, 1_900, null],
      ["Northern Table: A Winter Cookbook", "star", "brown", ["Cookery", "Illustrated", "Priority"], -160, 45, 220, 7_400, "Recipes and photography, with a marketing campaign after publication."],
      ["Where the River Remembers", "book", "teal", ["Literary", "Marketing"], -240, 30, 85, 3_100, null],
      ["Orbit of Small Things", "moon", "blue", ["Science fiction"], -260, -60, 75, 2_200, null],
      ["Paper Boats at Dusk", "paw", "slate", ["Picture book"], -44, null, 50, 1_100, null],
      ["The Orchard Almanac", "leaf", "teal", ["Nature", "Debut"], -4, 160, 80, 2_100, "A month-by-month notebook of one orchard, with the author’s sketches."],
    ] as const;
    const projects = await listProjects(tx);
    const books = details.flatMap((row) => {
      const project = projects.find((p) => p.bookTitle === row[0]);
      return project ? [{ project, row }] : [];
    });
    const untouched = ({ project: p }: (typeof books)[number]) =>
      !p.description &&
      !p.startDate &&
      p.budgetCents === null &&
      p.tags.length === 0 &&
      p.additionalAms.length === 0;
    if (books.length === 0 || !books.every(untouched)) return false;

    const alsoManaging: Record<string, string[]> = {
      "Salt and Cedar": [grace.id],
      "Beneath the Banyan": [grace.id],
      "Northern Table: A Winter Cookbook": [priya.id, grace.id],
      "The Clockwork Harbor": [priya.id],
      "The Winter Ledger": [grace.id],
      "Orbit of Small Things": [priya.id],
      "Paper Boats at Dusk": [grace.id],
      "The Orchard Almanac": [grace.id],
    };
    for (const { project, row } of books) {
      const [title, icon, color, tags, start, end, hours, dollars, description] = row;
      await updateProject(tx, you, project.id, {
        icon,
        color,
        tags: [...tags],
        startDate: day(start),
        endDate: end === null ? null : day(end),
        estimatedHours: hours,
        budgetCents: dollars * 100,
        description,
        ...(alsoManaging[title] && project.amId ? { additionalAmIds: alsoManaging[title] } : {}),
      });
    }
    return true;
  });
}

/**
 * Health ratings, concerns and cleared promises on the demo books. Separate, so
 * that demo data added before these existed can be given them. Returns false,
 * having done nothing, if there are no demo books or they already have some.
 */
export async function seedDemoHealth(db: Db, you: StaffDto) {
  return db.transaction(async (tx) => {
    const dana = await findStaffByEmail(tx, DEMO_STAFF.dana.email);
    const marcus = await findStaffByEmail(tx, DEMO_STAFF.marcus.email);
    if (!dana?.isActive || !marcus?.isActive) return false;

    const projects = await listProjects(tx);
    const book = (title: string) => projects.find((p) => p.bookTitle === title);
    const mornings = book("A Field Guide to Quiet Mornings");
    const harbor = book("The Clockwork Harbor");
    const banyan = book("Beneath the Banyan");
    const cookbook = book("Northern Table: A Winter Cookbook");
    const ids = [mornings, harbor, banyan, cookbook].flatMap((p) => p?.id ?? []);
    if (ids.length === 0) return false;
    const rated = await tx
      .select({ id: healthEvents.id })
      .from(healthEvents)
      .where(inArray(healthEvents.projectId, ids));
    const raised = await tx
      .select({ id: concerns.id })
      .from(concerns)
      .where(inArray(concerns.projectId, ids));
    if (rated.length + raised.length > 0) return false;

    // A complaint: this book turns Red, and nothing more is offered to the client.
    if (mornings) {
      await recordHealth(tx, dana, mornings.id, {
        rating: "yellow",
        checkpoint: "cover_approval",
        reason: "A third cover direction was asked for, and replies have slowed.",
      });
      await raiseConcern(tx, you, mornings.id, {
        summary: "Unhappy that a third cover direction may be charged for.",
        severity: "major",
        ownerId: dana.id,
      });
    }
    if (harbor) {
      await raiseConcern(tx, you, harbor.id, {
        summary: "Worried the illustrator’s hours will push the map back.",
        severity: "minor",
      });
    }
    if (banyan) {
      await recordHealth(tx, marcus, banyan.id, {
        rating: "green",
        checkpoint: "welcome_call",
        reason: "Warm welcome call, and clear about the order of work.",
      });
      const { details } = await getHandoff(tx, banyan.id);
      if (details?.promises?.length) {
        await approveSpokenPromises(tx, you, banyan.id, { promises: details.promises });
      }
    }
    if (cookbook) {
      const health = await raiseConcern(tx, marcus, cookbook.id, {
        summary: "Asked twice when the trailer script would arrive.",
        severity: "minor",
      });
      await updateConcern(tx, marcus, health.concerns[0].id, {
        status: "resolved",
        resolution: "Sent the script, with a date for the next draft.",
      });
      await recordHealth(tx, marcus, cookbook.id, {
        rating: "green",
        checkpoint: "before_publishing",
        reason: "Pleased with the cover and interior.",
      });
    }
    return true;
  });
}

/**
 * One demo book made ready for a welcome call (first dates, decided promises, the
 * client's own date, and what the project manager wrote out for the agent). Only
 * adds. Separate, so that older demo data can be given it. Returns false, having
 * done nothing, if the book is not there or has been prepared already.
 */
export async function seedDemoCallPrep(db: Db, you: StaffDto) {
  return db.transaction(async (tx) => {
    const priya = await findStaffByEmail(tx, DEMO_STAFF.priya.email);
    const marcus = await findStaffByEmail(tx, DEMO_STAFF.marcus.email);
    const almanac = (await listProjects(tx)).find((p) => p.bookTitle === "The Orchard Almanac");
    if (!priya?.isActive || !marcus?.isActive || !almanac) return false;
    const [prepared] = await tx
      .select({ projectId: callPreps.projectId })
      .from(callPreps)
      .where(eq(callPreps.projectId, almanac.id));
    if (prepared) return false;
    const { day, add } = tools(tx);

    const types = (await listDeliverables(tx, almanac.id)).map((d) => d.type);
    const first = [
      ["cover", 11, "A first cover concept for you to look at"],
      ["editorial_review", 14, "Our editorial review of your manuscript"],
    ] as const;
    for (const [type, due, clientNextStep] of first) {
      if (!types.includes(type)) {
        await add(priya, almanac, { type, waitingOn: "team", dueDate: day(due), clientNextStep });
      }
    }
    const { details } = await getHandoff(tx, almanac.id);
    if (details?.promises?.length) {
      await approveSpokenPromises(tx, you, almanac.id, { promises: details.promises });
    }
    if (!almanac.clientTargetDate) {
      await updateProject(tx, you, almanac.id, {
        clientTargetDate: day(120),
        clientTargetReason: "the orchard’s open day",
      });
    }
    const { packageLines } = await getCallPrep(tx, priya, almanac.id);
    await saveCallPrep(tx, priya, almanac.id, {
      packageLines: packageLines.filter((line) => screenText(line).length === 0).slice(0, 3),
      concernLines: ["Wondering whether the pencil sketches will print clearly"],
      expectationLines: ["Hoping to have the book on sale in the orchard’s own shop"],
      tightDeadline: false,
    });
    await addDiscoveryNote(tx, marcus, almanac.id, {
      kind: "answer",
      topic: "libraries_bookstores",
      text: "Would like the book on sale in the orchard’s own shop.",
    });
    return true;
  });
}

/**
 * Finished voice agent calls on the demo books: two handed to a person,
 * suggestions waiting, approved and turned down, a welcome call with its report,
 * a card made on a call that a production member has been put on, and a client
 * marked Do not call. No switch is turned on. Returns false, having done nothing, if there are no demo books or
 * there have already been calls about them.
 */
export async function seedDemoAgent(db: Db, you: StaffDto) {
  return db.transaction(async (tx) => {
    const projects = await listProjects(tx);
    const book = (title: string) => projects.find((p) => p.bookTitle === title);
    const banyan = book("Beneath the Banyan");
    const mornings = book("A Field Guide to Quiet Mornings");
    if (!banyan || !mornings || !(await findStaffByEmail(tx, DEMO_STAFF.dana.email))) return false;
    const called = await tx
      .select({ id: agentSessions.id })
      .from(agentSessions)
      .where(inArray(agentSessions.projectId, [banyan.id, mornings.id]));
    if (called.length > 0) return false;

    /** One call, run through the same tools an agent would use. */
    async function call(
      projectId: string,
      flow: AgentFlow,
      steps: [AgentToolName, object][],
      transcript: TranscriptLine[],
    ) {
      const { session } = await createSession(tx, {
        projectId,
        flow,
        mode: "simulated",
        verification: "verified",
        startedById: you.id,
      });
      for (const [tool, input] of steps) await performTool(tx, session, tool, input);
      await saveTranscript(tx, session.id, transcript);
      return session;
    }

    await call(
      banyan.id,
      "brief_gathering",
      [
        ["get_status", {}],
        [
          "propose_answer",
          {
            briefType: "formatting_publishing",
            field: "spacingPreferences",
            value: "Generous margins, with a little more space between lines than usual.",
          },
        ],
        ["propose_correction", { target: "project", field: "genre", value: "Literary family saga" }],
        ["schedule_callback", { about: "how the interior samples will arrive" }],
        ["log_call_note", { summary: "Answered the spacing question and corrected the genre." }],
        ["end_call", {}],
      ],
      [
        { speaker: "agent", text: "Hey, it's June from your book team. Got a minute for a couple of questions?" },
        { speaker: "caller", text: "Yes, that is fine." },
        { speaker: "agent", text: "How would you like the spacing inside the book?" },
        { speaker: "caller", text: "Generous margins, and a bit more space between the lines." },
      ],
    );
    await call(
      mornings.id,
      "status_update",
      [
        ["get_status", {}],
        ["log_open_question", { question: "Will the third cover direction be charged for?" }],
        ["transfer_to_human", { reason: "upset" }],
      ],
      [
        { speaker: "agent", text: "Hey, it's June from your book team with a quick update. Is now okay?" },
        { speaker: "caller", text: "Fine. But will I be charged for another cover?" },
        { speaker: "agent", text: "I cannot answer that. I will ask your project manager to take this over." },
      ],
    );
    // They told a member of staff they would rather ring than be rung.
    await setDoNotCall(tx, you, mornings.clientId, { on: true });

    const priya = await findStaffByEmail(tx, DEMO_STAFF.priya.email);
    const ivy = await findStaffByEmail(tx, DEMO_TEAM.ivy.email);
    const almanac = book("The Orchard Almanac");
    const harbor = book("The Clockwork Harbor");
    const cartographer = book("The Cartographer’s Apprentice");

    // A welcome call, and what the project manager made of its suggestions.
    if (almanac && priya?.isActive) {
      const welcome = await call(
        almanac.id,
        "welcome_call",
        [
          ["get_status", {}],
          ["get_missing_questions", {}],
          [
            "propose_answer",
            {
              briefType: "formatting_publishing",
              field: "fontPreferences",
              value: "A warm serif, like an old field guide.",
            },
          ],
          ["propose_correction", { target: "client", field: "preferredChannel", value: "Email" }],
          [
            "log_discovery",
            { kind: "answer", topic: "success", text: "Seeing it on the shelf in time for the open day." },
          ],
          ["propose_checkpoint", { rating: "green", reason: "Happy with the plan, and clear about whom to contact." }],
          ["log_call_note", { summary: "Introduced the project manager and account manager, and went through the next steps." }],
          ["end_call", {}],
        ],
        [
          { speaker: "agent", text: "Hi, is this Colette?" },
          { speaker: "caller", text: "Yes, speaking." },
          { speaker: "agent", text: "Hey Colette! It's June from Marketing and Publishing House, your project coordinator on The Orchard Almanac. How are you doing today?" },
          { speaker: "caller", text: "Good, thanks. Go ahead." },
          { speaker: "agent", text: "Priya Raman is your project manager and looks after the schedule. Marcus Bell is your account manager and looks after your plan." },
          { speaker: "caller", text: "Good. Please write to me from now on, email is easier. And I would like a warm serif." },
        ],
      );
      for (const proposal of await listProposals(tx, priya, eq(agentProposals.sessionId, welcome.id))) {
        await decideProposal(tx, priya, proposal.id, {
          decision: proposal.kind === "brief_answer" ? "reject" : "approve",
        });
      }
    }

    // A status call that leaves two cards. A production member is put on one of
    // them, and so may read that one and not the other.
    if (harbor && priya?.isActive) {
      const question = "When will the fold-out map be ready to look at?";
      await call(
        harbor.id,
        "status_update",
        [
          ["get_status", {}],
          ["log_open_question", { question }],
          ["schedule_callback", { about: "the print schedule", preferredTime: "a weekday morning" }],
          [
            "capture_revision_feedback",
            { work: "Editorial review", feedback: "Wants the notes on the middle chapters explained with examples." },
          ],
          ["propose_client_update", { summary: "Asked when the fold-out map will be ready, and for a call about the print schedule." }],
          ["end_call", {}],
        ],
        [
          { speaker: "agent", text: "Hey, it's June with a quick update on your book. Is now okay?" },
          { speaker: "caller", text: "Yes. When can I look at the map? And could someone call me about printing?" },
          { speaker: "agent", text: "I will pass both to your project manager." },
        ],
      );
      const asked = (await listProjectTasks(tx, priya, harbor.id)).find(
        (t) => t.fromCall && t.title.endsWith(question),
      );
      if (asked && ivy?.isActive) {
        const { clientTasks } = await getCardOptions(tx, priya, harbor.id);
        await updateTask(tx, priya, asked.id, {
          addMemberIds: [ivy.id],
          relatedTaskId: clientTasks.find((d) => d.title.toLowerCase().includes("map"))?.id,
        });
      }
    }

    // A caller who would rather not talk to an AI: a person takes over.
    if (cartographer) {
      await call(
        cartographer.id,
        "status_update",
        [["transfer_to_human", { reason: "no_ai" }]],
        [
          { speaker: "agent", text: "I've got a quick update on your book. Is now all right?" },
          { speaker: "caller", text: "Is this an AI? I would rather talk to a person." },
          { speaker: "agent", text: "Yes, I am. Would you like Marcus to call you instead?" },
          { speaker: "caller", text: "Yes please." },
        ],
      );
    }
    return true;
  });
}

/** The demo data is for a developer's own machine, and cannot be taken out again. */
export function requireLocalDatabase(url: string | undefined, nodeEnv?: string) {
  if (!url) throw new Error("DATABASE_URL is not set.");
  const { hostname, pathname } = new URL(url);
  if (nodeEnv === "production" || !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
    throw new Error("Refusing to run: demo data goes only into a database on this machine.");
  }
  return `${pathname.slice(1)} on ${hostname}`;
}

/**
 * Adds the demo data, all of it or none. It only ever adds: nothing already there
 * is changed. Returns false, having done nothing, if it was added before.
 * `owner` is the admin whose My work should be busy.
 */
export async function seedDemo(db: Db, owner: StaffDto, password: string) {
  if (!isAdmin(owner.role) || !owner.isActive) {
    throw new Error("The demo data needs an active admin to own it.");
  }
  return db.transaction(async (tx) => {
    if (await findStaffByEmail(tx, DEMO_STAFF.priya.email)) return false;
    await build(tx, owner, password);
    return true;
  });
}
