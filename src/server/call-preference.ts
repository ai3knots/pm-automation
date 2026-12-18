// When one client may be rung: their time zone, the days and hours sales recorded in the handoff,
// and the company's own call hours when they asked for nothing in particular.
import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { clients, handoffs, projects } from "../db/schema";
import { DEFAULT_CALL_HOURS } from "../lib/ai-calls";
import { callHoursFor, describeCallWindow, parseContactHours } from "../lib/contact-window";
import type { Weekday } from "../lib/handoff";
import { type BusinessHours, parseBusinessHours } from "../lib/reminders";
import { businessTimeZone } from "./time-zone";

type Env = Record<string, string | undefined>;

export type CallPreference = {
  zone: string;
  /** The company's own hours. A call a person approved is held to these. */
  companyHours: BusinessHours;
  /** The client's hours when they asked for some, else the company's. The AI's calls keep to these. */
  hours: BusinessHours;
  days: Weekday[] | null;
  /** True when the client, not the company, set the hours or the days. */
  asked: boolean;
  /** One line of plain words for the planner. */
  summary: string;
};

export async function callPreference(db: Db, projectId: string, env: Env = process.env): Promise<CallPreference> {
  const [row] = await db
    .select({ zone: clients.timeZone, contactHours: handoffs.contactHours, contactDays: handoffs.contactDays })
    .from(projects)
    .innerJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(handoffs, eq(handoffs.projectId, projects.id))
    .where(eq(projects.id, projectId));
  const zone = row?.zone || businessTimeZone();
  const companyHours = parseBusinessHours(env.CALL_HOURS || DEFAULT_CALL_HOURS);
  const days = (row?.contactDays?.length ? (row.contactDays as Weekday[]) : null);
  const hours = callHoursFor(companyHours, row?.contactHours);
  const asked = !!parseContactHours(row?.contactHours) || !!days;
  return { zone, companyHours, hours, days, asked, summary: describeCallWindow(hours, days, zone) };
}
