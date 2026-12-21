// One visual language for status. Colour says whose move it is (grey: nobody yet,
// blue: ours, amber: the client's, green: finished) and the icon and words say
// which step. Red is kept for problems.
import {
  ArrowDown,
  ArrowUp,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  Eye,
  type LucideIcon,
  Minus,
  OctagonAlert,
  PackageCheck,
  PauseCircle,
  PencilLine,
  RotateCcw,
  Send,
  Sparkles,
  TriangleAlert,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { PURCHASE_STATUS_LABELS, type PurchaseStatus } from "@/lib/catalog";
import {
  CLIENT_STATUS_LABELS,
  type ClientStatus,
  type ProjectState,
  STATE_LABELS,
} from "@/lib/domain";
import { HEALTH_LABELS, type HealthRating } from "@/lib/health";
import { BRIEF_STATUS_LABELS, type BriefStatus } from "@/lib/intake";
import {
  TASK_PRIORITY_LABELS,
  TASK_STAGE_LABELS,
  type TaskPriority,
  type TaskStage,
} from "@/lib/task-board";

export type Tone = "idle" | "ours" | "theirs" | "done" | "alert";
type Look = [Tone, LucideIcon];

export const CLIENT_STATUS_LOOK: Record<ClientStatus, Look> = {
  not_started: ["idle", CircleDashed],
  in_progress: ["ours", PencilLine],
  internal_review: ["ours", Eye],
  revising: ["ours", RotateCcw],
  ready_to_send: ["ours", PackageCheck],
  with_client: ["theirs", Send],
  approved: ["done", CircleCheck],
  published: ["done", Sparkles],
  on_hold: ["idle", PauseCircle],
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
      {Icon && <Icon data-icon="inline-start" aria-hidden="true" />}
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

export const ClientStatusBadge = ({ status }: { status: ClientStatus }) =>
  badge(CLIENT_STATUS_LOOK[status], CLIENT_STATUS_LABELS[status]);

export const ProjectStateBadge = ({ state }: { state: ProjectState }) =>
  badge(STATE_LOOK[state], STATE_LABELS[state]);

export const BriefStatusBadge = ({ status }: { status: BriefStatus }) =>
  badge(BRIEF_LOOK[status], BRIEF_STATUS_LABELS[status]);

export const PurchaseStatusBadge = ({ status }: { status: PurchaseStatus }) =>
  badge(PURCHASE_LOOK[status], PURCHASE_STATUS_LABELS[status]);

const STAGE_LOOK: Record<TaskStage, Look> = {
  onboarded: ["idle", CircleDashed],
  todo: ["idle", CircleDashed],
  in_progress: ["ours", PencilLine],
  review: ["ours", Eye],
  revisions: ["ours", RotateCcw],
  waiting: ["theirs", Send],
  ready: ["ours", PackageCheck],
  completed: ["done", CircleCheck],
  on_hold: ["idle", PauseCircle],
  cancelled: ["idle", CircleSlash],
  published: ["done", Sparkles],
};

export const TaskStageBadge = ({ stage }: { stage: TaskStage }) =>
  badge(STAGE_LOOK[stage], TASK_STAGE_LABELS[stage]);

// Only urgent work is coloured: the rest is told apart by the arrow and the word.
const PRIORITY_LOOK: Record<TaskPriority, Look> = {
  low: ["idle", ArrowDown],
  medium: ["idle", Minus],
  high: ["theirs", ArrowUp],
  urgent: ["alert", TriangleAlert],
};

export const PriorityBadge = ({ priority }: { priority: TaskPriority }) =>
  badge(PRIORITY_LOOK[priority], `${TASK_PRIORITY_LABELS[priority]} priority`);

// Health uses the same colours; the icon and the word carry it without them.
const HEALTH_LOOK: Record<HealthRating, Look> = {
  green: ["done", CircleCheck],
  yellow: ["theirs", CircleAlert],
  red: ["alert", OctagonAlert],
};

/** How the relationship stands. No rating is never shown as a good one. */
export const HealthBadge = ({ rating }: { rating: HealthRating | null }) =>
  rating
    ? badge(HEALTH_LOOK[rating], `Health: ${HEALTH_LABELS[rating].toLowerCase()}`)
    : badge(["idle", CircleDashed], "Health: not rated");

export const ProblemBadge = ({ children }: { children: React.ReactNode }) => (
  <ToneBadge tone="alert" icon={TriangleAlert}>
    {children}
  </ToneBadge>
);
