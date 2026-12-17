// Progressive-disclosure Markdown playbooks loaded on demand by the unified coordinator.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

import { defineTool } from "./types";

export const PLAYBOOK_NAMES = [
  "inbound-email-triage",
  "cover-feedback",
  "overdue-deliverable",
  "brief-gap-review",
  "call-planning",
  "client-audit-promises",
  "client-audit-billing",
  "client-audit-comms",
] as const;

export type PlaybookName = (typeof PLAYBOOK_NAMES)[number];

/** Compact catalog placed in the stable system prompt prefix for Gemini implicit caching. */
export const PLAYBOOK_CATALOG = `AVAILABLE PLAYBOOKS (call \`load_playbook\` only when relevant to the current trigger):
- \`inbound-email-triage\`: When an inbound email arrived (safety checks, comment-first citation rules, when to call \`draft_client_email\` vs escalate).
- \`cover-feedback\`: When cover design files, revisions, or feedback are involved (\`compare_files\`, tagging owner/PM on the existing cover card).
- \`overdue-deliverable\`: When open cards are overdue or stalled (diagnosing blockers before moving stages or commenting).
- \`brief-gap-review\`: When handoff or brief submissions changed (spotting contradictions/scope mismatches via \`flag_scope_issue\`).
- \`call-planning\`: When calls are due (\`get_call_options\` -> \`queue_call\`) or an ended call transcript needs review (\`get_call_transcript\` -> \`propose_memory_note\`).`;

/** Compact catalog for Client Audit mode, placed in the static system prompt prefix. */
export const CLIENT_AUDIT_PLAYBOOK_CATALOG = `AVAILABLE AUDIT PLAYBOOKS (call \`load_playbook\` when auditing one of these domains):
- \`client-audit-promises\`: Auditing sales handoff promises, spoken promises, briefs, and open June commitments vs actual delivery.
- \`client-audit-billing\`: Auditing deals, project plans, installments/arrears, refunds/chargebacks, and pitch-block overrides.
- \`client-audit-comms\`: Auditing email response SLAs, voice call transcripts/CallReport checks, client mood, and open concerns.`;

const PLAYBOOKS_DIR = join(dirname(fileURLToPath(import.meta.url)), "playbooks");
const cache = new Map<PlaybookName, string>();

/** Reads and caches a human-authored SOP playbook from `playbooks/<name>.md`. */
export function readPlaybook(name: PlaybookName): string {
  const cached = cache.get(name);
  if (cached !== undefined) return cached;
  const content = readFileSync(join(PLAYBOOKS_DIR, `${name}.md`), "utf8");
  cache.set(name, content);
  return content;
}

/** On-demand read tool letting the coordinator load a domain SOP only when needed. */
export function loadPlaybookTool() {
  return defineTool({
    name: "load_playbook",
    description:
      "Load a concise domain SOP playbook by name when the current trigger matches it (progressive disclosure).",
    access: "read",
    schema: z.strictObject({
      name: z.enum(PLAYBOOK_NAMES),
    }),
    async execute(_ctx, { name }) {
      const content = readPlaybook(name);
      return {
        ok: true,
        output: { name, content },
      };
    },
  });
}
