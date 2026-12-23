// What a suggestion is called, wherever it is listed.
import { CORRECTABLE_LABELS, type ProposalPayload } from "../../lib/agent";
import { BRIEF_FIELDS } from "../../lib/brief-fields";
import { HEALTH_LABELS } from "../../lib/health";
import { BRIEF_TYPE_LABELS } from "../../lib/intake";
import { TASK_STAGE_LABELS } from "../../lib/task-board";

export function proposalTitle(payload: ProposalPayload) {
  switch (payload.kind) {
    case "brief_answer": {
      const field = BRIEF_FIELDS[payload.briefType].find((f) => f.key === payload.field);
      return `${BRIEF_TYPE_LABELS[payload.briefType]}: ${field?.label ?? payload.field}`;
    }
    case "client_correction":
    case "project_correction":
      return `Correct the ${CORRECTABLE_LABELS[payload.field]}`;
    case "health_checkpoint":
      return `Health after the welcome call: ${HEALTH_LABELS[payload.rating]}`;
    case "client_update":
      return "An update safe to tell the client";
    case "revision_feedback":
      return `Revision feedback: ${payload.work}`;
    case "email_draft":
      return `Email to the client: ${payload.subject}`;
    case "scope_flag":
      return `Confirm with sales: ${payload.title}`;
    case "task_suggestion":
      return payload.ownerName ? `Add a card for ${payload.ownerName}: ${payload.title}` : `Add a card: ${payload.title}`;
    case "card_change":
      return payload.changes.stage && Object.keys(payload.changes).length === 1
        ? `Move to ${TASK_STAGE_LABELS[payload.changes.stage]}: ${payload.work}`
        : `Change a card: ${payload.work}`;
    case "card_comment":
      return `Comment on: ${payload.work}`;
    case "memory_note":
      return "Something for June to remember about the client";
    case "roadmap":
      return `Roadmap: dates for ${payload.items.map((i) => i.work).join(", ")}`;
  }
}
