// Clean-room Capability + Scope RBAC definitions, shared by server and browser.
// Zero server imports. Never inspect role display names/slugs for authorization;
// always check capabilities, scopes, and explicit operational traits.
import type { Department, StaffRole } from "./roles";

export const ACCESS_SCOPES = ["own", "assigned", "downline", "all"] as const;
export type AccessScope = (typeof ACCESS_SCOPES)[number];

export const SCOPE_RANK: Record<AccessScope, number> = {
  own: 1,
  assigned: 2,
  downline: 3,
  all: 4,
};

export const SCOPE_LABELS: Record<AccessScope, string> = {
  own: "Own",
  assigned: "Assigned",
  downline: "Downline",
  all: "All",
};

export const CAPABILITIES = [
  // Leads (4)
  "leads.read",
  "leads.write",
  "leads.assign",
  "leads.reopen",
  // Projects (5)
  "projects.read",
  "projects.write",
  "projects.financials.read",
  "projects.team.assign",
  "projects.review",
  // Tasks (4)
  "tasks.read",
  "tasks.create",
  "tasks.manage",
  "tasks.work",
  // Client Comms & Health (3)
  "client_comms.read",
  "client_comms.write",
  "client_secrets.read",
  // AI & Voice Agents (3)
  "agent.inbox.read",
  "agent.proposals.decide",
  "agent.admin",
  // Staff, Org & Security (5)
  "staff.read",
  "staff.manage",
  "roles.manage",
  "audit.read",
  "security.manage",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export const CAPABILITY_META: Record<
  Capability,
  { group: string; label: string; allowedScopes: readonly AccessScope[] }
> = {
  "leads.read": { group: "Leads", label: "View leads & clients", allowedScopes: ["own", "assigned", "downline", "all"] },
  "leads.write": { group: "Leads", label: "Create, edit & close leads", allowedScopes: ["own", "assigned", "downline", "all"] },
  "leads.assign": { group: "Leads", label: "Claim & reassign lead owners", allowedScopes: ["downline", "all"] },
  "leads.reopen": { group: "Leads", label: "Reopen closed leads", allowedScopes: ["all"] },

  "projects.read": { group: "Projects", label: "View projects", allowedScopes: ["own", "assigned", "downline", "all"] },
  "projects.write": { group: "Projects", label: "Create & edit projects", allowedScopes: ["assigned", "downline", "all"] },
  "projects.financials.read": { group: "Projects", label: "View & manage financials, deals & payments", allowedScopes: ["assigned", "downline", "all"] },
  "projects.team.assign": { group: "Projects", label: "Assign PM & account managers", allowedScopes: ["assigned", "downline", "all"] },
  "projects.review": { group: "Projects", label: "Approve QA review & client-work stages", allowedScopes: ["assigned", "downline", "all"] },

  "tasks.read": { group: "Tasks", label: "Read task cards & comments", allowedScopes: ["own", "assigned", "downline", "all"] },
  "tasks.create": { group: "Tasks", label: "Create task cards", allowedScopes: ["assigned", "downline", "all"] },
  "tasks.manage": { group: "Tasks", label: "Edit, reassign & bulk-manage cards", allowedScopes: ["assigned", "downline", "all"] },
  "tasks.work": { group: "Tasks", label: "Work & move assigned cards, comment & upload", allowedScopes: ["own", "assigned", "downline", "all"] },

  "client_comms.read": { group: "Client Comms", label: "View client PII, briefs, emails, calls & concerns", allowedScopes: ["assigned", "downline", "all"] },
  "client_comms.write": { group: "Client Comms", label: "Email clients, confirm handoffs, log calls & concerns", allowedScopes: ["assigned", "downline", "all"] },
  "client_secrets.read": { group: "Client Comms", label: "Decrypt client vault credentials", allowedScopes: ["assigned", "all"] },

  "agent.inbox.read": { group: "AI & Voice", label: "View Agent Inbox, proposals & call logs", allowedScopes: ["assigned", "downline", "all"] },
  "agent.proposals.decide": { group: "AI & Voice", label: "Approve/reject AI proposals & undo AI actions", allowedScopes: ["assigned", "downline", "all"] },
  "agent.admin": { group: "AI & Voice", label: "Configure AI autopilot, KB & settings", allowedScopes: ["all"] },

  "staff.read": { group: "Staff & Security", label: "View staff directory & org chart", allowedScopes: ["downline", "all"] },
  "staff.manage": { group: "Staff & Security", label: "Manage staff, org reporting & passwords", allowedScopes: ["downline", "all"] },
  "roles.manage": { group: "Staff & Security", label: "Create & edit custom roles", allowedScopes: ["all"] },
  "audit.read": { group: "Staff & Security", label: "View login & security audit logs", allowedScopes: ["all"] },
  "security.manage": { group: "Staff & Security", label: "Manage IP allowlist & revoke sessions", allowedScopes: ["all"] },
};

export type RoleTraits = {
  isSystemAdmin: boolean;
  canBePm: boolean;
  canBeAm: boolean;
  inProductionPool: boolean;
  bypassIpAllowlist: boolean;
};

export type ActorRoleSummary = {
  id: string;
  slug: string;
  name: string;
  isPrimary: boolean;
};

export type Actor = {
  id: string;
  name: string;
  email: string;
  /** Legacy primary role slug for compatibility with existing UI/tests during transition. */
  role: StaffRole;
  isActive: true;
  department: Department | null;
  managedDepartments: Department[];
  reportsToId: string | null;
  bypassIpAllowlist: boolean;
  roles: ActorRoleSummary[];
  permissions: Partial<Record<Capability, AccessScope>>;
  traits: RoleTraits;
};

export function maxScope(a: AccessScope | undefined, b: AccessScope | undefined): AccessScope | undefined {
  if (!a) return b;
  if (!b) return a;
  return SCOPE_RANK[a] >= SCOPE_RANK[b] ? a : b;
}

export function scopeOf(
  actor: Pick<Actor, "permissions" | "traits"> | null | undefined,
  capability: Capability,
): AccessScope | null {
  if (!actor) return null;
  if (actor.traits?.isSystemAdmin) return "all";
  return actor.permissions[capability] ?? null;
}

export function can(
  actor: Pick<Actor, "permissions" | "traits"> | null | undefined,
  capability: Capability,
  minScope: AccessScope = "own",
): boolean {
  const held = scopeOf(actor, capability);
  if (!held) return false;
  return SCOPE_RANK[held] >= SCOPE_RANK[minScope];
}

export function hasFullProjectView(actor: Pick<Actor, "permissions" | "traits"> | null | undefined): boolean {
  return can(actor, "client_comms.read") || can(actor, "projects.financials.read");
}

/**
 * Privilege-escalation guard: checks whether `actor` holds at least every
 * permission/scope and trait of a target role/permission set.
 */
export function dominates(
  actor: Pick<Actor, "permissions" | "traits">,
  targetPermissions: Partial<Record<Capability, AccessScope>>,
  targetTraits: Partial<RoleTraits> = {},
): boolean {
  if (actor.traits.isSystemAdmin) return true;
  if (targetTraits.isSystemAdmin) return false;
  if (targetTraits.bypassIpAllowlist && !actor.traits.bypassIpAllowlist) return false;
  for (const cap of CAPABILITIES) {
    const needed = targetPermissions[cap];
    if (!needed) continue;
    const held = scopeOf(actor, cap);
    if (!held || SCOPE_RANK[held] < SCOPE_RANK[needed]) return false;
  }
  return true;
}

export type SeededRoleDefinition = {
  slug: string;
  name: string;
  description: string;
  isSystem: boolean;
  traits: RoleTraits;
  permissions: Partial<Record<Capability, AccessScope>>;
};

const ALL_TRUE_TRAITS: RoleTraits = {
  isSystemAdmin: true,
  canBePm: true,
  canBeAm: true,
  inProductionPool: false,
  bypassIpAllowlist: true,
};

const NO_TRAITS: RoleTraits = {
  isSystemAdmin: false,
  canBePm: false,
  canBeAm: false,
  inProductionPool: false,
  bypassIpAllowlist: false,
};

const ADMIN_PERMS: Partial<Record<Capability, AccessScope>> = Object.fromEntries(
  CAPABILITIES.map((c) => [c, "all"]),
) as Partial<Record<Capability, AccessScope>>;

const DEPT_HEAD_PERMS: Partial<Record<Capability, AccessScope>> = {
  "projects.read": "downline",
  "tasks.read": "downline",
  "tasks.create": "downline",
  "tasks.manage": "downline",
  "tasks.work": "downline",
  "staff.read": "downline",
};

export const SEEDED_ROLES: readonly SeededRoleDefinition[] = [
  {
    slug: "ceo",
    name: "CEO",
    description: "Full executive access across all units, financials, AI governance, and security.",
    isSystem: true,
    traits: ALL_TRUE_TRAITS,
    permissions: ADMIN_PERMS,
  },
  {
    slug: "vp",
    name: "VP (Operations / Commercial)",
    description: "Full operational and commercial leadership access.",
    isSystem: true,
    traits: ALL_TRUE_TRAITS,
    permissions: ADMIN_PERMS,
  },
  {
    slug: "it",
    name: "IT & Systems Administrator",
    description: "Full technical, RBAC, security, mailbox, and system configuration access.",
    isSystem: true,
    traits: { ...ALL_TRUE_TRAITS, canBePm: false, canBeAm: false },
    permissions: ADMIN_PERMS,
  },
  {
    slug: "project_manager_sales",
    name: "Client & Sales Project Manager",
    description: "Manages assigned book projects, client comms, and deals.",
    isSystem: true,
    traits: { ...NO_TRAITS, canBePm: true, canBeAm: true },
    permissions: {
      "leads.read": "assigned",
      "leads.write": "assigned",
      "projects.read": "assigned",
      "projects.write": "assigned",
      "projects.financials.read": "assigned",
      "projects.team.assign": "assigned",
      "projects.review": "assigned",
      "tasks.read": "assigned",
      "tasks.create": "assigned",
      "tasks.manage": "assigned",
      "tasks.work": "assigned",
      "client_comms.read": "assigned",
      "client_comms.write": "assigned",
      "client_secrets.read": "assigned",
      "agent.inbox.read": "assigned",
      "agent.proposals.decide": "assigned",
    },
  },
  {
    slug: "upsale_head",
    name: "Upsales Head",
    description: "Oversees downline upsellers, their assigned books, deals, and client comms.",
    isSystem: true,
    traits: { ...NO_TRAITS, canBeAm: true },
    permissions: {
      "leads.read": "downline",
      "leads.write": "downline",
      "leads.assign": "downline",
      "projects.read": "downline",
      "projects.write": "downline",
      "projects.financials.read": "downline",
      "projects.team.assign": "downline",
      "projects.review": "downline",
      "tasks.read": "downline",
      "tasks.create": "downline",
      "tasks.manage": "downline",
      "tasks.work": "downline",
      "client_comms.read": "downline",
      "client_comms.write": "downline",
      "client_secrets.read": "assigned",
      "agent.inbox.read": "downline",
      "agent.proposals.decide": "downline",
      "staff.read": "downline",
    },
  },
  {
    slug: "upseller",
    name: "Upseller",
    description: "Account & upsell specialist scoped strictly to assigned books and clients.",
    isSystem: true,
    traits: { ...NO_TRAITS, canBeAm: true },
    permissions: {
      "leads.read": "assigned",
      "leads.write": "assigned",
      "projects.read": "assigned",
      "projects.write": "assigned",
      "projects.financials.read": "assigned",
      "projects.review": "assigned",
      "tasks.read": "assigned",
      "tasks.create": "assigned",
      "tasks.manage": "assigned",
      "tasks.work": "assigned",
      "client_comms.read": "assigned",
      "client_comms.write": "assigned",
      "agent.inbox.read": "assigned",
      "agent.proposals.decide": "assigned",
    },
  },
  {
    slug: "front_sale_head",
    name: "Front Sales Head",
    description: "Manages front-sales pipeline, claimable pool, and downline sellers.",
    isSystem: true,
    traits: NO_TRAITS,
    permissions: {
      "leads.read": "downline",
      "leads.write": "downline",
      "leads.assign": "downline",
      "projects.financials.read": "downline",
      "staff.read": "downline",
    },
  },
  {
    slug: "front_seller",
    name: "Front Seller",
    description: "Closes open leads, logs follow-ups, and records front-sale deals.",
    isSystem: true,
    traits: NO_TRAITS,
    permissions: {
      "leads.read": "own",
      "leads.write": "own",
      "projects.financials.read": "own",
    },
  },
  {
    slug: "writing_head",
    name: "Editorial & Writing Head",
    description: "Leads writing and editing teams across their downline books and tasks.",
    isSystem: true,
    traits: NO_TRAITS,
    permissions: DEPT_HEAD_PERMS,
  },
  {
    slug: "design_head",
    name: "Design Head",
    description: "Leads cover & design specialists across their downline books and tasks.",
    isSystem: true,
    traits: NO_TRAITS,
    permissions: DEPT_HEAD_PERMS,
  },
  {
    slug: "development_head",
    name: "Development & Formatting Head",
    description: "Leads website & formatting specialists across their downline.",
    isSystem: true,
    traits: NO_TRAITS,
    permissions: DEPT_HEAD_PERMS,
  },
  {
    slug: "publishing_smm_head",
    name: "Publishing & Social Media Head",
    description: "Leads publishing & distribution specialists across their downline.",
    isSystem: true,
    traits: NO_TRAITS,
    permissions: DEPT_HEAD_PERMS,
  },
  {
    slug: "marketing_head",
    name: "Growth & Marketing Head",
    description: "Leads marketing team and has read-only visibility into lead attribution & funnel.",
    isSystem: true,
    traits: NO_TRAITS,
    permissions: {
      ...DEPT_HEAD_PERMS,
      "leads.read": "all",
    },
  },
  {
    slug: "animation_head",
    name: "Animation & Motion Head",
    description: "Leads animation & video specialists across their downline.",
    isSystem: true,
    traits: NO_TRAITS,
    permissions: DEPT_HEAD_PERMS,
  },
  {
    slug: "hr_manager",
    name: "HR Manager",
    description: "Manages staff directory, org chart, and password resets without client/financial access.",
    isSystem: true,
    traits: NO_TRAITS,
    permissions: {
      "staff.read": "all",
      "staff.manage": "all",
      "audit.read": "all",
      "tasks.read": "own",
      "tasks.work": "own",
    },
  },
  {
    slug: "production_member",
    name: "Production Specialist",
    description: "Works on assigned production tasks without access to client PII or financials.",
    isSystem: true,
    traits: { ...NO_TRAITS, inProductionPool: true },
    permissions: {
      "projects.read": "own",
      "tasks.read": "own",
      "tasks.work": "own",
    },
  },
  {
    slug: "employee",
    name: "Standard Staff",
    description: "Standard internal staff member working on assigned tasks.",
    isSystem: true,
    traits: { ...NO_TRAITS, inProductionPool: true },
    permissions: {
      "projects.read": "own",
      "tasks.read": "own",
      "tasks.work": "own",
    },
  },
  // High-value agency presets
  {
    slug: "unit_manager",
    name: "Unit Manager",
    description: "Full commercial, delivery, and staff oversight scoped to their reporting unit.",
    isSystem: false,
    traits: { ...NO_TRAITS, canBePm: true, canBeAm: true },
    permissions: {
      "leads.read": "downline",
      "leads.write": "downline",
      "leads.assign": "downline",
      "projects.read": "downline",
      "projects.write": "downline",
      "projects.financials.read": "downline",
      "projects.team.assign": "downline",
      "projects.review": "downline",
      "tasks.read": "downline",
      "tasks.create": "downline",
      "tasks.manage": "downline",
      "tasks.work": "downline",
      "client_comms.read": "downline",
      "client_comms.write": "downline",
      "agent.inbox.read": "downline",
      "agent.proposals.decide": "downline",
      "staff.read": "downline",
      "staff.manage": "downline",
    },
  },
  {
    slug: "qa_reviewer",
    name: "QA Reviewer",
    description: "Reviews quality and approves internal/client deliverables across books without pricing access.",
    isSystem: false,
    traits: NO_TRAITS,
    permissions: {
      "projects.read": "all",
      "projects.review": "all",
      "tasks.read": "all",
      "tasks.work": "all",
    },
  },
  {
    slug: "operations_manager",
    name: "Operations Manager",
    description: "Cross-project delivery oversight, PM assignment, and payment verification.",
    isSystem: false,
    traits: { ...NO_TRAITS, canBePm: true, canBeAm: true },
    permissions: {
      "leads.read": "all",
      "leads.assign": "all",
      "projects.read": "all",
      "projects.write": "all",
      "projects.financials.read": "all",
      "projects.team.assign": "all",
      "projects.review": "all",
      "tasks.read": "all",
      "tasks.create": "all",
      "tasks.manage": "all",
      "tasks.work": "all",
      "client_comms.read": "all",
      "client_comms.write": "all",
      "agent.inbox.read": "all",
      "agent.proposals.decide": "all",
      "staff.read": "all",
    },
  },
];
