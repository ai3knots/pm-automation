// The eleven handoff fields from Stage 1 of the SOP, and where each one lives.
// Each has exactly one home, so nothing is typed twice.
export const HANDOFF_FIELDS = [
  { key: "clientName", label: "Client Name", storedIn: "clients.name" },
  { key: "bookTitle", label: "Book Title", storedIn: "projects.book_title" },
  { key: "genre", label: "Genre", storedIn: "projects.genre" },
  {
    key: "packagePurchased",
    label: "Package Purchased",
    storedIn: "project_plans (or projects.package for older records)",
  },
  { key: "manuscriptStatus", label: "Manuscript Status", storedIn: "handoffs.manuscript_status" },
  { key: "coverForm", label: "Cover Form / Questionnaire", storedIn: "briefs (cover_design)" },
  {
    key: "clientExpectations",
    label: "Client Expectations",
    storedIn: "handoffs.client_expectations",
  },
  { key: "promisesMade", label: "Promises Made During Sale", storedIn: "handoffs.promises" },
  {
    key: "preferredCommunication",
    label: "Preferred Communication Method",
    storedIn: "clients.preferred_channel",
  },
  { key: "welcomeCallTime", label: "Welcome Call Time", storedIn: "handoffs.welcome_call_at" },
  {
    key: "futureRequirements",
    label: "Potential Future Requirements",
    storedIn: "handoffs.future_requirements",
  },
] as const;

export type HandoffFieldKey = (typeof HANDOFF_FIELDS)[number]["key"];
