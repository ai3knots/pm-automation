"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { FormError, SubmitButton } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { ToneBadge } from "@/components/status";
import type { DoNotCallDto } from "@/lib/agent";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

/** Whether the voice agent may call this client. */
export function DoNotCallSection({
  clientId,
  initial,
  timeZone,
}: {
  clientId: string;
  initial: DoNotCallDto;
  timeZone: string;
}) {
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: ["leads", clientId, "do-not-call"],
    queryFn: () => api<DoNotCallDto>(`/leads/${clientId}/do-not-call`),
    initialData: initial,
  });
  const change = useMutation({
    mutationFn: (on: boolean) =>
      api(`/leads/${clientId}/do-not-call`, { method: "PATCH", body: { on } }),
    meta: { success: "Saved" },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["leads", clientId] }),
  });
  const { on, since, by } = state.data;

  return (
    <Section
      title="Do not call"
      description="While this is on, the voice agent does not call this client. It switches it on itself if they ask it to stop calling."
    >
      <FormError error={state.error ?? change.error} />
      <div className="flex flex-col items-start gap-2 text-sm">
        {on ? <ToneBadge tone="alert">On</ToneBadge> : <ToneBadge tone="idle">Off</ToneBadge>}
        {on && since && (
          <p className="text-muted-foreground">
            Switched on by {by}, {formatDateTime(since, timeZone)}.
          </p>
        )}
        <SubmitButton
          type="button"
          variant="outline"
          size="sm"
          pending={change.isPending}
          onClick={() => change.mutate(!on)}
        >
          {on ? "Allow calls again" : "Switch on Do not call"}
        </SubmitButton>
      </div>
    </Section>
  );
}
