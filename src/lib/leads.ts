// A lead is someone the company is talking to; once marked closed (paid) the same
// record is a client. These rules are free of server imports so screens can use them.
import { managesAccounts, type StaffRole } from "./roles";

export const LEAD_STATUSES = ["open", "closed"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  open: "Open",
  closed: "Closed (paid)",
};

export const LEAD_STAGES = [
  "new",
  "contacted",
  "qualified",
  "proposal_sent",
  "negotiating",
  "follow_up",
  "won",
  "lost",
  "unqualified",
] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const LEAD_STAGE_LABELS: Record<LeadStage, string> = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  proposal_sent: "Proposal sent",
  negotiating: "Negotiating",
  follow_up: "Follow up",
  won: "Won (closed)",
  lost: "Lost",
  unqualified: "Unqualified",
};

export const LEAD_CHANNELS = [
  "google_ads",
  "meta_ads",
  "organic",
  "referral",
  "inbound_call",
  "outbound",
  "partner",
  "import",
  "other",
] as const;
export type LeadChannel = (typeof LEAD_CHANNELS)[number];

export const LEAD_CHANNEL_LABELS: Record<LeadChannel, string> = {
  google_ads: "Google Ads",
  meta_ads: "Meta Ads",
  organic: "Organic",
  referral: "Referral",
  inbound_call: "Inbound call",
  outbound: "Outbound",
  partner: "Partner",
  import: "Imported",
  other: "Other",
};

export const LEAD_EVENT_KINDS = [
  "created",
  "updated",
  "stage_changed",
  "assigned",
  "claimed",
  "released",
  "closed",
  "reopened",
  "imported",
] as const;
export type LeadEventKind = (typeof LEAD_EVENT_KINDS)[number];

/** Front sales look after a lead until it is paid. After that, account management does. */
export const canEditLead = (role: StaffRole, status: LeadStatus) =>
  managesAccounts(role) || status === "open";
