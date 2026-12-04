// A lead is someone the company is talking to; once marked closed (paid) the same
// record is a client. These rules are free of server imports so screens can use them.
import { managesAccounts, type StaffRole } from "./roles";

export const LEAD_STATUSES = ["open", "closed"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  open: "Open",
  closed: "Closed (paid)",
};

export const LEAD_EVENT_KINDS = ["created", "updated", "assigned", "closed", "reopened"] as const;
export type LeadEventKind = (typeof LEAD_EVENT_KINDS)[number];

/** Front sales look after a lead until it is paid. After that, account management does. */
export const canEditLead = (role: StaffRole, status: LeadStatus) =>
  managesAccounts(role) || status === "open";
