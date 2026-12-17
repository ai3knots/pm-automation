import { z } from "zod";

import { BRIEF_TYPES, type BriefType } from "./intake";

/** A verified reference backing an AI-authored comment or proposal. */
export type CommentSource =
  | { kind: "call"; sessionId: string; label: string; quote?: string }
  | { kind: "email"; emailId: string; label: string; quote?: string }
  | { kind: "brief"; briefType: BriefType; label: string; quote?: string }
  | { kind: "handoff"; label: string; quote?: string };

/** Extended citation types supported by the unified Client Audit AI assistant. */
export type AuditCitation =
  | { kind: "call"; sessionId: string; projectId?: string; label: string; quote?: string }
  | { kind: "email"; emailId: string; label: string; quote?: string }
  | { kind: "brief"; briefType: BriefType; projectId?: string; label: string; quote?: string }
  | { kind: "handoff"; projectId?: string; label: string; quote?: string }
  | { kind: "file"; fileId: string; projectId: string; label: string; quote?: string }
  | { kind: "card"; taskId: string; projectId: string; label: string; quote?: string }
  | { kind: "payment"; paymentId: string; clientId: string; label: string; quote?: string }
  | { kind: "deal"; dealId: string; clientId: string; label: string; quote?: string }
  | { kind: "concern"; concernId: string; projectId: string; label: string; quote?: string }
  | { kind: "proposal"; proposalId: string; projectId: string; label: string; quote?: string }
  | { kind: "comment"; commentId: string; taskId: string; projectId: string; label: string; quote?: string }
  | { kind: "lead_note"; noteId: string; clientId: string; label: string; quote?: string }
  | { kind: "memory"; memoryId: string; clientId: string; label: string; quote?: string };

/** Unverified source citation emitted by an AI model before server validation. */
export const sourceRef = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("call"),
    sessionId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("email"),
    emailId: z.string().min(1).max(60),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("brief"),
    briefType: z.enum(BRIEF_TYPES),
    quote: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal("handoff"),
    quote: z.string().max(200).optional(),
  }),
]);
export type SourceRef = z.infer<typeof sourceRef>;

/** Where account management can inspect the full underlying record for a source. */
export function sourceHref(projectId: string, source: CommentSource): string {
  switch (source.kind) {
    case "call":
      return `/agent-inbox?session=${encodeURIComponent(source.sessionId)}`;
    case "email":
      return `/projects/${projectId}?email=${encodeURIComponent(source.emailId)}`;
    case "brief":
      return `/projects/${projectId}/briefs/${source.briefType}`;
    case "handoff":
      return `/projects/${projectId}/handoff`;
  }
}
