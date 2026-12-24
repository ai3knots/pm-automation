// The only view of a project a voice agent gets. It is built field by field, so
// anything added to the records stays inside until someone names it here. Do not
// build it from project status: that carries hand-typed package text, internal
// IDs and proposal wording.
import { asc, eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import {
  briefs,
  callPreps,
  clients,
  discoveryNotes,
  handoffs,
  projects,
} from "../../db/schema";
import {
  type AgentContext,
  type AgentPreview,
  DISCOVERY_TOPIC_LABELS,
  type Withheld,
} from "../../lib/agent";
import { callbackSlots } from "../../lib/call-slots";
import { parseContactHours } from "../../lib/contact-window";
import { BRIEF_FIELDS, isAnswered } from "../../lib/brief-fields";
import { FORM_FACTS, WEEKDAY_NAMES, type Weekday } from "../../lib/handoff";
import { agreedLines, agreedPlatforms, agreedServices, leftOut } from "../../lib/agreed-services";
import { PLAN_CATALOG, type PlanCode } from "../../lib/catalog";
import { dateIn } from "../../lib/dates";
import {
  CLIENT_STATUS_LABELS,
  workTitle,
  spokenTitle,
  STAGE_LABELS,
  STATE_LABELS,
} from "../../lib/domain";
import {
  BOOK_FORMAT_LABELS,
  type BriefStatus,
  BRIEF_TYPE_LABELS,
  type ManuscriptStatus,
} from "../../lib/intake";
import { screenText } from "../../lib/screen";
import { clientSafe, listClientWork } from "../client-tasks";
import { healthSummaries, pitchBlocks } from "../health";
import { readAgreed } from "../agreed-services";
import { getProject } from "../projects";
import { FORM_TITLES } from "../forms/send";
import { listClientSafeEntries } from "../status";
import { businessTimeZone } from "../time-zone";
import { memoriesForJune } from "./memory";
import { agreementsForJune } from "../memory/facts";
import { pendingFeedbackOn } from "../memory/ledger";
import { callReadiness } from "./readiness";

export type AgentOptions = {
  now?: Date;
  /** The approved inclusion lines per plan. Defaults to the catalog's. */
  approvedWording?: Partial<Record<PlanCode, readonly string[]>>;
};

type Item = AgentContext["deliverables"][number];

/** Whether a piece of client work is waiting on the client. */
const whoseMoveIsClient = (full: Parameters<typeof clientSafe>[0]) => clientSafe(full).waitingOn === "client";

const MANUSCRIPT_SPOKEN: Record<ManuscriptStatus, string> = {
  not_yet_written: "still to be written",
  partial_draft: "partly drafted",
  complete_unedited: "complete and not yet edited",
  previously_edited: "complete and edited once before",
  final_approved: "final and approved",
};
/** So an agent never says a form arrived when it did not. */
const QUESTIONNAIRE_SPOKEN: Record<BriefStatus, string | null> = {
  not_sent: "not sent to them yet",
  sent: "not received yet",
  submitted: "received",
  needs_information: "received, with some answers still needed",
  accepted: "received",
  not_needed: null,
};

/** Our late work is said first, then what waits on the client, then work in hand. */
const rank = (d: Item) =>
  d.nextMove === "team" && d.overdue ? 0 : d.nextMove === "client" ? 1 : d.nextMove === "team" ? 2 : 3;

export async function buildAgentContext(
  db: Db,
  projectId: string,
  { now = new Date(), approvedWording }: AgentOptions = {},
): Promise<Pick<AgentPreview, "context" | "withheld">> {
  const project = await getProject(db, projectId);
  const timeZone = businessTimeZone();
  const today = dateIn(timeZone, now);
  const withheld: Withheld[] = [];
  /** The text if it passes the screen; otherwise nothing, and a note for staff. */
  const screened = (where: string, text: string | null) => {
    if (!text) return null;
    const reasons = screenText(text);
    if (reasons.length === 0) return text;
    withheld.push({ where, reasons });
    return null;
  };
  const screenedList = (where: string, lines: string[]) =>
    lines.flatMap((line) => screened(where, line) ?? []);

  const found = await listClientWork(db, project.id, { now });
  // Work the client has already given feedback on is the team's move while a person reviews
  // it, so June never asks them for it again or reads out its date as theirs.
  const feedbackWaiting = new Set<string>();
  for (const full of found) {
    if (whoseMoveIsClient(full) && (await pendingFeedbackOn(db, project.id, full.id)).length > 0) feedbackWaiting.add(full.id);
  }
  const items = found.map((full) => {
    const d = clientSafe(full);
    if (feedbackWaiting.has(full.id)) {
      const view: Item = {
        title: spokenTitle({ ...d, name: screened(`Name of ${workTitle({ ...d, name: null })}`, d.name) }),
        status: "Their feedback is with the team to review",
        nextMove: "team",
        dueDate: null,
        overdue: false,
        clientNextStep: null,
      };
      return { id: full.id, type: d.type, view };
    }
    const plain = workTitle({ ...d, name: null });
    const name = screened(`Name of ${plain}`, d.name);
    // Work on hold has no date we can promise, or say has been missed.
    const paused = d.status === "on_hold";
    const view: Item = {
      title: spokenTitle({ ...d, name }),
      status: CLIENT_STATUS_LABELS[d.status],
      nextMove: d.waitingOn,
      dueDate: paused ? null : d.dueDate,
      overdue: !paused && d.overdue,
      // Finished work asks nothing of the client, whatever was last written on the card.
      clientNextStep:
        d.waitingOn === "nobody" ? null : screened(`Client next step on ${workTitle({ ...d, name })}`, d.clientNextStep),
    };
    return { id: full.id, type: d.type, view };
  });

  /** The date we still expect to meet for the first work of a kind. */
  const eta = (type: "editorial_review" | "cover") =>
    items.find(
      ({ type: own, view }) =>
        own === type && view.nextMove !== "client" && !view.overdue && view.dueDate,
    )?.view.dueDate ?? null;

  const [prep] = await db.select().from(callPreps).where(eq(callPreps.projectId, project.id));
  const { plans: purchased, list: agreed } = await readAgreed(db, project.id);
  const lines = agreedLines(purchased, agreed);
  const plans = purchased.map((p, index) => {
    const def = p.planCode ? PLAN_CATALOG[p.planCode] : null;
    const approved = approvedWording
      ? p.planCode
        ? (approvedWording[p.planCode] ?? [])
        : []
      : (def?.spokenInclusions ?? []);
    const cleared = prep?.packageLines ?? [];
    return {
      name: p.name,
      formats: (def?.formats ?? []).map((f) => BOOK_FORMAT_LABELS[f]),
      // Agreed with this client, and approved for saying aloud: by the business, or
      // for this book by the PM.
      included: screenedList(
        `What ${p.name} includes`,
        lines
          .filter((l) => l.planId === p.id || (index === 0 && l.planId === null))
          .map((l) => l.text)
          .filter((line) => approved.includes(line) || cleared.includes(line)),
      ),
    };
  });
  const platforms = agreedPlatforms(agreed).map((p) => p.label);

  const [client] = await db
    .select({ preferredChannel: clients.preferredChannel })
    .from(clients)
    .where(eq(clients.id, project.clientId));

  const tracked = await db
    .select({ type: briefs.type, status: briefs.status, answers: briefs.answers })
    .from(briefs)
    .where(eq(briefs.projectId, project.id))
    .orderBy(asc(briefs.type));
  const waitingBriefs = tracked.filter(
    (b) => b.status === "sent" || b.status === "needs_information",
  );
  const coverBrief = tracked.find((b) => b.type === "cover_design");
  const clientActions = [
    ...items
      .filter(({ view }) => view.nextMove === "client")
      .map(({ view }) =>
        view.clientNextStep ? `${view.title}: ${view.clientNextStep}` : `Look at ${view.title}`,
      ),
    ...waitingBriefs.map((b) => `Answer the ${BRIEF_TYPE_LABELS[b.type]} questions`),
  ];

  // Anything the client has told us about any of their books.
  const notes = await db
    .select({ topic: discoveryNotes.topic, text: discoveryNotes.text, kind: discoveryNotes.kind })
    .from(discoveryNotes)
    .innerJoin(projects, eq(discoveryNotes.projectId, projects.id))
    .where(eq(projects.clientId, project.clientId))
    .orderBy(asc(discoveryNotes.sequence));
  const knownAnswers = notes
    .filter((n) => n.kind === "answer")
    .flatMap((n) => {
      const answer = screened("Something known about the author", n.text);
      return answer ? [{ topic: DISCOVERY_TOPIC_LABELS[n.topic], answer }] : [];
    });

  const recentUpdates = (await listClientSafeEntries(db, project.id)).flatMap((entry) => {
    const summary = screened("A client-safe timeline entry", entry.summary);
    return summary ? [{ occurredAt: entry.occurredAt, summary }] : [];
  });

  const [handoff] = await db
    .select({
      promises: handoffs.promises,
      cleared: handoffs.spokenPromises,
      manuscriptStatus: handoffs.manuscriptStatus,
      contactDays: handoffs.contactDays,
      contactHours: handoffs.contactHours,
      language: handoffs.language,
    })
    .from(handoffs)
    .where(eq(handoffs.projectId, project.id));
  const promises = screenedList(
    "A cleared promise from the sale",
    (handoff?.promises ?? []).filter((promise) => handoff.cleared?.includes(promise)),
  );

  const blocks = await pitchBlocks(db, project.clientId);
  const health = (await healthSummaries(db, [project.id])).get(project.id);

  const goal = project.clientTargetDate;
  return {
    context: {
      timeZone,
      today,
      client: {
        name: project.clientName,
        preferredChannel: screened("Preferred channel", client.preferredChannel),
      },
      book: {
        title: project.bookTitle,
        genre: screened("Genre", project.genre),
        manuscriptStatus: handoff?.manuscriptStatus
          ? MANUSCRIPT_SPOKEN[handoff.manuscriptStatus]
          : null,
        coverQuestionnaire: coverBrief ? QUESTIONNAIRE_SPOKEN[coverBrief.status] : null,
        platforms,
        targetDate:
          goal && goal >= today
            ? {
                date: goal,
                reason: screened("Reason for the target date", project.clientTargetReason),
                tight: prep?.tightDeadline ?? false,
              }
            : null,
      },
      team: { projectManager: project.pmName, accountManager: project.amName },
      forms: tracked.flatMap((b) => {
        const status = QUESTIONNAIRE_SPOKEN[b.status];
        if (status === null) return [];
        const fields = BRIEF_FIELDS[b.type];
        const given = (key: string) => (b.answers as Record<string, unknown> | null)?.[key];
        return [
          {
            form: FORM_TITLES[b.type],
            status,
            purpose: FORM_FACTS[b.type].purpose,
            unlocks: FORM_FACTS[b.type].unlocks,
            questions: fields.length,
            answered: fields.filter((f) => isAnswered(f, given(f.key))).length,
            stillNeeded: fields.filter((f) => f.required && !isAnswered(f, given(f.key))).length,
          },
        ];
      }),
      stage: STAGE_LABELS[project.stage],
      state: STATE_LABELS[project.state],
      services: {
        agreed: agreedServices(agreed).map((s) => s.label),
        notAgreed: screenedList("A service the client did not take", leftOut(agreed)),
      },
      plans,
      etas: { editorialReview: eta("editorial_review"), coverConcept: eta("cover") },
      deliverables: items.map((i) => i.view).sort((a, b) => rank(a) - rank(b)),
      clientActions,
      knownAnswers,
      hopes: screenedList("Something the client hopes for", prep?.expectationLines ?? []),
      concernsToRaise: screenedList("A worry to raise gently", prep?.concernLines ?? []),
      recentUpdates,
      promises,
      callbackSlots: callbackSlots(today, {
        hours: parseContactHours(handoff?.contactHours),
        days: (handoff?.contactDays as Weekday[] | null | undefined) ?? null,
      }),
      contact: {
        bestDays: handoff?.contactDays?.length ? handoff.contactDays.map((d) => WEEKDAY_NAMES[d as Weekday]) : null,
        bestHours: screened("The client's best contact hours", handoff?.contactHours ?? null),
        language: screened("The client's language", handoff?.language ?? null),
      },
      memory: await memoriesForJune(db, project.clientId, now),
      ...(await agreementsForJune(db, project.clientId, project.id)),
      rules: {
        mayOfferServices: false,
        needsPerson: blocks.length > 0 || health?.rating === "red",
      },
    },
    withheld,
  };
}

/** What staff are shown: the same view, and whether a welcome call could start. */
export async function previewAgentContext(db: Db, projectId: string): Promise<AgentPreview> {
  const built = await buildAgentContext(db, projectId);
  return {
    ...built,
    welcome: await callReadiness(db, projectId, "welcome_call"),
    briefs: await callReadiness(db, projectId, "brief_gathering"),
  };
}
