export type BrandItem = {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  color: string | null;
  defaultMailAccountId: string | null;
  emailSignature: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ProcessorType = "card" | "bank_transfer" | "wallet" | "check" | "other";

export const PROCESSOR_LABELS: Record<ProcessorType, string> = {
  card: "Card",
  bank_transfer: "Bank transfer",
  wallet: "Wallet",
  check: "Check",
  other: "Other",
};

export type PaymentModeItem = {
  id: string;
  slug: string;
  name: string;
  processorType: ProcessorType;
  brandId: string | null;
  defaultFeeBps: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type LeadChannel =
  | "google_ads"
  | "meta_ads"
  | "organic"
  | "referral"
  | "inbound_call"
  | "outbound"
  | "partner"
  | "import"
  | "other";

export const LEAD_CHANNEL_LABELS: Record<LeadChannel, string> = {
  google_ads: "Google Ads",
  meta_ads: "Meta Ads",
  organic: "Organic",
  referral: "Referral",
  inbound_call: "Inbound Call",
  outbound: "Outbound",
  partner: "Partner",
  import: "Import",
  other: "Other",
};

export type LeadSourceItem = {
  id: string;
  slug: string;
  name: string;
  channel: LeadChannel;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type MailAccountPurpose = "brand_shared" | "pm_personal" | "sales_personal" | "support";
export type MailAccountProvider = "gmail_imap" | "generic_imap";

export const MAIL_PURPOSE_LABELS: Record<MailAccountPurpose, string> = {
  brand_shared: "Brand shared",
  pm_personal: "PM personal",
  sales_personal: "Sales personal",
  support: "Support",
};

export type MailAccountItem = {
  id: string;
  address: string;
  displayName: string;
  purpose: MailAccountPurpose;
  brandId: string | null;
  ownerStaffId: string | null;
  provider: MailAccountProvider;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  trustedAuthHost: string;
  uidValidity: number | null;
  lastSyncedUid: number | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  pausedUntil: string | null;
  canSend: boolean;
  canSync: boolean;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type EmailTemplateItem = {
  id: string;
  slug: string;
  name: string;
  category: string;
  brandId: string | null;
  subject: string;
  body: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SecurityAuditLogItem = {
  id: string;
  sequence: number;
  event: string;
  actorId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  targetType: string | null;
  targetId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  summary: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
};
