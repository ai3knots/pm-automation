"use client";

// What the upseller handed over when they sold more to this client: the PM or AM accepts each one.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Send } from "lucide-react";

import { FormError, SubmitButton } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { ToneBadge } from "@/components/status";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import { DATE_FLEXIBILITY_LABELS, SALES_FORM_STATE_LABELS, type UpsellAddendumDto } from "@/lib/handoff";
import { BRIEF_TYPE_LABELS, type BriefType } from "@/lib/intake";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 text-sm md:grid-cols-[13rem_minmax(0,1fr)]">
      <span className="font-semibold">{label}</span>
      <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">{children}</span>
    </div>
  );
}

export function UpsellAddenda({ projectId, canAccept, timeZone }: { projectId: string; canAccept: boolean; timeZone: string }) {
  const queryClient = useQueryClient();
  const addenda = useQuery({
    queryKey: ["projects", projectId, "handoff", "addenda"],
    queryFn: () => api<UpsellAddendumDto[]>(`/projects/${projectId}/handoff/addenda`),
  });
  const accept = useMutation({
    mutationFn: (dealId: string) => api(`/projects/${projectId}/handoff/addenda/${dealId}/accept`, { method: "POST", body: {} }),
    meta: { success: "Upsell handoff accepted" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const list = addenda.data ?? [];
  if (list.length === 0) return null;

  return (
    <Section title="Added after the sale">
      <ul aria-label="Upsell handoffs" className="flex flex-col gap-4">
        {list.map((a) => {
          const forms = Object.entries(a.forms) as [BriefType, keyof typeof SALES_FORM_STATE_LABELS][];
          return (
            <li key={a.dealId} className="flex flex-col gap-3 rounded-lg border bg-background p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">
                  {a.title} <span className="font-normal text-muted-foreground">({a.dealNumber})</span>
                </p>
                {a.status === "accepted" ? (
                  <ToneBadge tone="done" icon={CircleCheck}>
                    Accepted{a.acceptedBy ? ` by ${a.acceptedBy}` : ""}
                  </ToneBadge>
                ) : (
                  <ToneBadge tone="idle" icon={Send}>
                    With the PM
                  </ToneBadge>
                )}
              </div>
              <Row label="Recorded by">
                {a.submittedBy ?? "Sales"} on {formatDateTime(a.submittedAt, timeZone)}
              </Row>
              <Row label="Promised on top of the plan">{a.deliverables.length > 0 ? a.deliverables.join("\n") : "Nothing"}</Row>
              <Row label="Brief forms sent">
                {forms.filter(([, state]) => state !== "not_sent").length > 0
                  ? forms
                      .filter(([, state]) => state !== "not_sent")
                      .map(([type, state]) => `${BRIEF_TYPE_LABELS[type]}: ${SALES_FORM_STATE_LABELS[state]}`)
                      .join("\n")
                  : "None"}
              </Row>
              {a.targetDate && (
                <Row label="Client wants it by">
                  {a.targetDate}
                  {a.dateFlexibility ? ` (${DATE_FLEXIBILITY_LABELS[a.dateFlexibility].toLowerCase()})` : ""}
                </Row>
              )}
              {a.extrasGiven && <Row label="Free items or discounts">{a.extrasGiven}</Row>}
              {a.notes && <Row label="Notes">{a.notes}</Row>}
              {a.needsSignoff && <Row label="Needs PM sign-off">{a.signoffNote ?? "Yes"}</Row>}
              {a.status === "submitted" && canAccept && (
                <div>
                  <SubmitButton
                    type="button"
                    pending={accept.isPending && accept.variables === a.dealId}
                    pendingLabel="Accepting…"
                    onClick={() => accept.mutate(a.dealId)}
                  >
                    Accept upsell handoff
                  </SubmitButton>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <FormError error={accept.error ?? addenda.error} />
    </Section>
  );
}
