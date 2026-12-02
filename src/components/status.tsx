// One visual language for status. Colour says whose move it is (grey: nobody yet,
// blue: ours, amber: the client's, green: finished) and the icon and words say
// which step. Red is kept for problems.
import {
  CircleCheck,
  CircleDashed,
  CircleSlash,
  Eye,
  type LucideIcon,
  PauseCircle,
  PencilLine,
  RotateCcw,
  Send,
  TriangleAlert,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { PURCHASE_STATUS_LABELS, type PurchaseStatus } from "@/lib/catalog";
import {
  DELIVERABLE_STATUS_LABELS,
  type DeliverableStatus,
  type ProjectState,
  REVIEW_STATE_LABELS,
  type ReviewState,
  STATE_LABELS,
} from "@/lib/domain";
import { BRIEF_STATUS_LABELS, type BriefStatus } from "@/lib/intake";

export type Tone = "idle" | "ours" | "theirs" | "done" | "alert";
type Look = [Tone, LucideIcon];

export const DELIVERABLE_LOOK: Record<DeliverableStatus, Look> = {
  not_started: ["idle", CircleDashed],
  in_progress: ["ours", PencilLine],
  internal_review: ["ours", Eye],
  with_client: ["theirs", Send],
  changes_requested: ["ours", RotateCcw],
  approved: ["done", CircleCheck],
};

const REVIEW_LOOK: Record<ReviewState, Look> = {
  awaiting_review: ["ours", Eye],
  ready_to_send: ["ours", Send],
  returned: ["ours", RotateCcw],
  sent: ["theirs", Send],
  client_approved: ["done", CircleCheck],
  client_changes: ["ours", RotateCcw],
  lapsed: ["idle", CircleSlash],
};

const STATE_LOOK: Record<ProjectState, Look> = {
  active: ["ours", PencilLine],
  on_hold: ["idle", PauseCircle],
  completed: ["done", CircleCheck],
  cancelled: ["idle", CircleSlash],
};

const BRIEF_LOOK: Record<BriefStatus, Look> = {
  not_sent: ["idle", CircleDashed],
  sent: ["theirs", Send],
  submitted: ["ours", Eye],
  needs_information: ["theirs", RotateCcw],
  accepted: ["done", CircleCheck],
  not_needed: ["idle", CircleSlash],
};

const PURCHASE_LOOK: Record<PurchaseStatus, Look> = {
  active: ["ours", PencilLine],
  completed: ["done", CircleCheck],
  cancelled: ["idle", CircleSlash],
};

export function ToneBadge({
  tone,
  icon: Icon,
  children,
  className,
}: {
  tone: Tone;
  icon?: LucideIcon;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Badge variant={tone} className={className}>
      {Icon && <Icon aria-hidden="true" />}
      {children}
    </Badge>
  );
}

function badge([tone, icon]: Look, label: string) {
  return (
    <ToneBadge tone={tone} icon={icon}>
      {label}
    </ToneBadge>
  );
}

export const DeliverableStatusBadge = ({ status }: { status: DeliverableStatus }) =>
  badge(DELIVERABLE_LOOK[status], DELIVERABLE_STATUS_LABELS[status]);

export const ReviewStateBadge = ({ state }: { state: ReviewState }) =>
  badge(REVIEW_LOOK[state], REVIEW_STATE_LABELS[state]);

export const ProjectStateBadge = ({ state }: { state: ProjectState }) =>
  badge(STATE_LOOK[state], STATE_LABELS[state]);

export const BriefStatusBadge = ({ status }: { status: BriefStatus }) =>
  badge(BRIEF_LOOK[status], BRIEF_STATUS_LABELS[status]);

export const PurchaseStatusBadge = ({ status }: { status: PurchaseStatus }) =>
  badge(PURCHASE_LOOK[status], PURCHASE_STATUS_LABELS[status]);

export const ProblemBadge = ({ children }: { children: React.ReactNode }) => (
  <ToneBadge tone="alert" icon={TriangleAlert}>
    {children}
  </ToneBadge>
);
