// The company's roles, and what each of them may do here. Nothing else decides
// from a role's name. Free of server imports so the browser can use it.

export const STAFF_ROLES = [
  "animation_head",
  "ceo",
  "design_head",
  "development_head",
  "employee",
  "front_sale_head",
  "front_seller",
  "hr_manager",
  "it",
  "marketing_head",
  "production_member",
  "project_manager_sales",
  "publishing_smm_head",
  "upsale_head",
  "upseller",
  "vp",
  "writing_head",
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ROLE_LABELS: Record<StaffRole, string> = {
  animation_head: "Animation & Motion Head",
  ceo: "CEO",
  design_head: "Design Head",
  development_head: "Development & Formatting Head",
  employee: "Standard Staff",
  front_sale_head: "Front Sales Head",
  front_seller: "Front Seller",
  hr_manager: "HR Manager",
  it: "IT & Systems Administrator",
  marketing_head: "Growth & Marketing Head",
  production_member: "Production Specialist",
  project_manager_sales: "Client & Sales Project Manager",
  publishing_smm_head: "Publishing & Social Media Head",
  upsale_head: "Upsales Head",
  upseller: "Upseller",
  vp: "VP (Operations / Commercial)",
  writing_head: "Editorial & Writing Head",
};

export const DEPARTMENTS = [
  "writing",
  "editing",
  "cover_design",
  "websites",
  "publishing",
  "marketing",
  "animation",
] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const DEPARTMENT_LABELS: Record<Department, string> = {
  writing: "Writing",
  editing: "Editing",
  cover_design: "Cover & design",
  websites: "Websites",
  publishing: "Publishing",
  marketing: "Marketing",
  animation: "Animation",
};

/** The production departments each department head leads. */
const LED_BY: Partial<Record<StaffRole, readonly Department[]>> = {
  writing_head: ["writing", "editing"],
  design_head: ["cover_design"],
  development_head: ["websites"],
  publishing_smm_head: ["publishing"],
  marketing_head: ["marketing"],
  animation_head: ["animation"],
};

export const ADMIN_ROLES = ["ceo", "vp", "it"] as const satisfies readonly StaffRole[];
const ACCOUNT_ROLES: readonly StaffRole[] = ["project_manager_sales", "upsale_head", "upseller"];
const PM_ROLES: readonly StaffRole[] = ["project_manager_sales", "ceo", "vp"];
const AM_ROLES: readonly StaffRole[] = [...ACCOUNT_ROLES, "ceo", "vp"];
const SALES_ROLES: readonly StaffRole[] = ["front_sale_head", "front_seller"];

/** Manages staff and the agent switches, and may act for any project's PM or AM. */
export const isAdmin = (role: StaffRole) => (ADMIN_ROLES as readonly StaffRole[]).includes(role);

/**
 * Sees all projects and leads, with prices, concerns and briefs. Everyone else
 * is limited to the work they are given.
 */
export const managesAccounts = (role: StaffRole) => isAdmin(role) || ACCOUNT_ROLES.includes(role);

export const canBePm = (role: StaffRole) => PM_ROLES.includes(role);
export const canBeAm = (role: StaffRole) => AM_ROLES.includes(role);

export const isFrontSales = (role: StaffRole) => SALES_ROLES.includes(role);
export const worksLeads = (role: StaffRole) => managesAccounts(role) || isFrontSales(role);
/** Sees every front-sales lead, and may say whose each one is. */
export const headsFrontSales = (role: StaffRole) => role === "front_sale_head";

export const departmentsLedBy = (role: StaffRole): readonly Department[] => LED_BY[role] ?? [];

/** Whether a department is recorded on the person. Heads' departments follow from the role. */
export const needsDepartment = (role: StaffRole) =>
  role === "employee" || role === "production_member";

/** The roles someone in this role and department may report to. None: they report to nobody here. */
export function headRolesFor(role: StaffRole, department: Department | null): StaffRole[] {
  if (role === "upseller") return ["upsale_head"];
  if (role === "front_seller") return ["front_sale_head"];
  if (!needsDepartment(role) || !department) return [];
  return STAFF_ROLES.filter((head) => departmentsLedBy(head).includes(department));
}

/** What a page or an API route asks of the person using it. */
export type Access = "anyone" | "leads" | "accounts" | "admin";

const ADMITS: Record<Access, (role: StaffRole) => boolean> = {
  anyone: () => true,
  leads: worksLeads,
  accounts: managesAccounts,
  admin: isAdmin,
};

export const hasAccess = (role: StaffRole, access: Access) => ADMITS[access](role);
