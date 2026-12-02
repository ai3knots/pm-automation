// Allowed values shared by the database schema, validation and screens.
// Keep this file free of server imports so the browser can use it.
export const STAFF_ROLES = ["admin", "pm", "am"] as const;
export const PROJECT_STAGES = [
  "onboarding",
  "production",
  "finalization",
  "assessment",
  "publishing",
  "published",
] as const;
export const PROJECT_STATES = ["active", "on_hold", "completed", "cancelled"] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];
export type ProjectStage = (typeof PROJECT_STAGES)[number];
export type ProjectState = (typeof PROJECT_STATES)[number];

export const ROLE_LABELS: Record<StaffRole, string> = {
  admin: "Admin",
  pm: "Project Manager",
  am: "Account Manager",
};

export const STAGE_LABELS: Record<ProjectStage, string> = {
  onboarding: "Onboarding",
  production: "Production",
  finalization: "Finalization",
  assessment: "Assessment",
  publishing: "Publishing",
  published: "Published",
};

export const STATE_LABELS: Record<ProjectState, string> = {
  active: "Active",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const MIN_PASSWORD_LENGTH = 12;

export type StaffDto = {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  isActive: boolean;
};

export type ClientDto = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  preferredChannel: string | null;
  timeZone: string | null;
  updatedAt: string;
};

export type ProjectDto = {
  id: string;
  clientId: string;
  clientName: string;
  bookTitle: string;
  genre: string | null;
  package: string | null;
  pmId: string | null;
  pmName: string | null;
  amId: string | null;
  amName: string | null;
  stage: ProjectStage;
  state: ProjectState;
  updatedAt: string;
};
