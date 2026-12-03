// The only view of a project a voice agent gets. It is built field by field, so
// anything added to the records stays inside until someone names it here. Do not
// build it from project status: that carries hand-typed package text, internal
// IDs and proposal wording.
import { eq } from "drizzle-orm";

import type { Db } from "../../db/client";
import { handoffs } from "../../db/schema";
import type { AgentContext, AgentPreview, Withheld } from "../../lib/agent";
import { PLAN_CATALOG, type PlanCode } from "../../lib/catalog";
import {
  DELIVERABLE_STATUS_LABELS,
  deliverableTitle,
  STAGE_LABELS,
  STATE_LABELS,
} from "../../lib/domain";
import { screenText } from "../../lib/screen";
import { clientSafe, listDeliverables } from "../deliverables";
import { pitchBlocks, healthSummaries } from "../health";
import { listPlans } from "../plans";
import { getProject } from "../projects";
import { listClientSafeEntries } from "../status";
import { businessTimeZone } from "../time-zone";

export type AgentOptions = {
  now?: Date;
  /** Whether the client may be told how many revision rounds are used. Off unless switched on. */
  shareRoundCounts?: boolean;
  /** The approved inclusion lines per plan. Defaults to the catalog's. */
  approvedWording?: Partial<Record<PlanCode, readonly string[]>>;
};

export async function buildAgentContext(
  db: Db,
  projectId: string,
  {
    now = new Date(),
    shareRoundCounts = process.env.AGENT_SHARE_ROUND_COUNTS === "true",
    approvedWording,
  }: AgentOptions = {},
): Promise<AgentPreview> {
  const project = await getProject(db, projectId);
  const withheld: Withheld[] = [];
  /** The text if it passes the screen; otherwise nothing, and a note for staff. */
  const screened = (where: string, text: string | null) => {
    if (!text) return null;
    const reasons = screenText(text);
    if (reasons.length === 0) return text;
    withheld.push({ where, reasons });
    return null;
  };

  const deliverables = (await listDeliverables(db, project.id, { now })).map((full) => {
    const d = clientSafe(full);
    const plain = deliverableTitle({ ...d, name: null });
    const name = screened(`Name of ${plain}`, d.name);
    const title = deliverableTitle({ ...d, name });
    const view: AgentContext["deliverables"][number] = {
      title,
      status: DELIVERABLE_STATUS_LABELS[d.status],
      nextMove: d.waitingOn,
      dueDate: d.dueDate,
      overdue: d.overdue,
      clientNextStep: screened(`Client next step on ${title}`, d.clientNextStep),
    };
    if (shareRoundCounts) {
      view.revisionRounds = {
        used: full.rounds.used,
        allowed: full.rounds.allowed,
        unlimited: full.rounds.policy === "unlimited",
      };
    }
    return view;
  });

  const plans = (await listPlans(db, project.id))
    .filter((p) => p.status !== "cancelled")
    .map((p) => {
      const approved = approvedWording
        ? (approvedWording[p.planCode] ?? [])
        : PLAN_CATALOG[p.planCode].spokenInclusions;
      return {
        name: p.name,
        // Both bought by this client and approved for saying aloud.
        included: p.inclusions
          .filter((line) => approved.includes(line))
          .flatMap((line) => screened(`What ${p.name} includes`, line) ?? []),
      };
    });

  const recentUpdates = (await listClientSafeEntries(db, project.id)).flatMap((entry) => {
    const summary = screened("A client-safe timeline entry", entry.summary);
    return summary ? [{ occurredAt: entry.occurredAt, summary }] : [];
  });

  const [handoff] = await db
    .select({ promises: handoffs.promises, cleared: handoffs.spokenPromises })
    .from(handoffs)
    .where(eq(handoffs.projectId, project.id));
  const promises = (handoff?.promises ?? [])
    .filter((promise) => handoff.cleared?.includes(promise))
    .flatMap((promise) => screened("A cleared promise from the sale", promise) ?? []);

  const blocks = await pitchBlocks(db, project.clientId);
  const health = (await healthSummaries(db, [project.id])).get(project.id);

  return {
    context: {
      timeZone: businessTimeZone(),
      client: { name: project.clientName },
      book: { title: project.bookTitle, genre: screened("Genre", project.genre) },
      team: { projectManager: project.pmName, accountManager: project.amName },
      stage: STAGE_LABELS[project.stage],
      state: STATE_LABELS[project.state],
      plans,
      deliverables,
      recentUpdates,
      promises,
      rules: {
        mayOfferServices: false,
        handOverToHuman: blocks.length > 0 || health?.rating === "red",
      },
    },
    withheld,
  };
}
