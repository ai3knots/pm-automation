"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { FormError } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { HeldHandoffDto } from "@/lib/account-work";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

function Held({ item, timeZone }: { item: HeldHandoffDto; timeZone: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const accept = useMutation({
    mutationFn: () => api<{ projectId: string }>(`/handoffs/${item.id}/accept`, { method: "POST", body: {} }),
    meta: { success: "Accepted. The project is ready" },
    onSuccess: ({ projectId }) => router.push(`/projects/${projectId}/handoff`),
    // Refused again, it may now be held for another reason.
    onSettled: () => {
      for (const key of [["handoffs"], ["clients"], ["projects"]]) queryClient.invalidateQueries({ queryKey: key });
    },
  });
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
        <span className="font-semibold wrap-anywhere">
          {item.bookTitle}, {item.clientName}
        </span>
        <span className="text-muted-foreground wrap-anywhere">
          Sent by {item.submittedBy ?? "an unknown address"}, {formatDateTime(item.submittedAt, timeZone)}
        </span>
        <span className="wrap-anywhere">{item.reason}</span>
        <FormError error={accept.error} />
      </div>
      <Button
        type="button"
        size="sm"
        aria-label={`Accept the handoff for ${item.bookTitle}`}
        disabled={accept.isPending}
        onClick={() => accept.mutate()}
      >
        {accept.isPending && <Spinner data-icon="inline-start" aria-hidden="true" />}
        Accept
      </Button>
    </li>
  );
}

/** Handoff forms that did not become a project. Nothing shows when there are none. */
export function HeldHandoffs({ timeZone }: { timeZone: string }) {
  const held = useQuery({
    queryKey: ["handoffs", "held"],
    queryFn: () => api<HeldHandoffDto[]>("/handoffs/held"),
    // They come in through the worker.
    refetchInterval: 60_000,
  });
  if (held.error) return <FormError error={held.error} />;
  if (!held.data?.length) return null;
  return (
    <Section
      title={`Sales handoffs held (${held.data.length})`}
      description="These did not become a project. Accepting one creates it in your name."
    >
      <ul className="divide-y text-sm">
        {held.data.map((item) => (
          <Held key={item.id} item={item} timeZone={timeZone} />
        ))}
      </ul>
    </Section>
  );
}
