import { CircleCheck, CircleDashed } from "lucide-react";

import { ToneBadge } from "@/components/status";
import { LEAD_STATUS_LABELS, type LeadStatus } from "@/lib/leads";

export const LeadStatusBadge = ({ status }: { status: LeadStatus }) => (
  <ToneBadge
    tone={status === "closed" ? "done" : "idle"}
    icon={status === "closed" ? CircleCheck : CircleDashed}
  >
    {LEAD_STATUS_LABELS[status]}
  </ToneBadge>
);
