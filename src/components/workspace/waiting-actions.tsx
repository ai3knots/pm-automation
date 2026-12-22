"use client";

import { ProposalCard } from "@/components/agent/proposal-card";
import { FormError } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { formatDateTime } from "@/lib/dates";
import type { WorkspaceDto } from "@/lib/workspace";

import { useAgentAction, useWorkspace } from "./use-workspace";

/** A call that waits for a person's yes. */
export function HeldCall({
  clientId,
  call,
  timeZone,
}: {
  clientId: string;
  call: WorkspaceDto["heldCalls"][number];
  timeZone: string;
}) {
  const act = useAgentAction(clientId);
  const send = (action: "release" | "cancel") =>
    act.mutate({ path: `/ai-autopilot/calls/${call.id}`, body: { action } });
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border bg-card p-3 text-sm">
      <p className="font-semibold">
        {call.what}, {call.bookTitle}
      </p>
      <p className="text-muted-foreground wrap-anywhere">
        {call.reason} No earlier than {formatDateTime(call.earliestAt, timeZone)}.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={act.isPending} onClick={() => send("release")}>
          {act.isPending && <Spinner data-icon="inline-start" aria-hidden="true" />}
          Confirm the call
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={act.isPending} onClick={() => send("cancel")}>
          Don&apos;t call
        </Button>
      </div>
      <FormError error={act.error} />
    </div>
  );
}

/** Under a chat answer: the confirm step for what it prepared, or that it is settled. */
export function PreparedAction({
  clientId,
  proposalId,
  callId,
  timeZone,
}: {
  clientId: string;
  proposalId?: string;
  callId?: string;
  timeZone: string;
}) {
  const { data } = useWorkspace(clientId);
  if (!data) return <Spinner />;
  const proposal = data.proposals.find((p) => p.id === proposalId);
  if (proposal) return <ProposalCard proposal={proposal} timeZone={timeZone} />;
  const call = data.heldCalls.find((c) => c.id === callId);
  if (call) return <HeldCall clientId={clientId} call={call} timeZone={timeZone} />;
  return <p className="text-xs text-muted-foreground">Already decided.</p>;
}
