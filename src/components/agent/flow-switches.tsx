"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ConfirmButton } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { type AgentFlow, FLOW_CALLS, type FlowSwitchDto } from "@/lib/agent";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

export function FlowSwitches({
  serverEnabled,
  flows,
  isAdmin,
  timeZone,
}: {
  serverEnabled: boolean;
  flows: FlowSwitchDto[];
  isAdmin: boolean;
  timeZone: string;
}) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: ({ flow, enabled }: { flow: AgentFlow; enabled: boolean }) =>
      api(`/agent-flows/${flow}`, { method: "PATCH", body: { enabled } }),
    meta: { success: "Switch saved" },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["agent"] }),
  });

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>
        {serverEnabled
          ? "Voice agents are switched on for this server. Each kind of call also needs its own switch."
          : "Voice agents are switched off for this server, so no call can do anything, whatever the switches below say. The server setting AGENTS_ENABLED turns them on."}
      </p>
      <ul className="divide-y border-t">
        {flows.map(({ flow, enabled, updatedBy, updatedAt }) => (
          <li key={flow} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 flex-col items-start gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{FLOW_CALLS[flow]}</span>
                <ToneBadge tone={enabled ? "ours" : "idle"}>{enabled ? "On" : "Off"}</ToneBadge>
              </span>
              {updatedBy && updatedAt && (
                <span className="text-muted-foreground">
                  Set by {updatedBy}, {formatDateTime(updatedAt, timeZone)}
                </span>
              )}
            </div>
            {isAdmin &&
              (enabled ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={save.isPending}
                  aria-label={`Turn off ${FLOW_CALLS[flow].toLowerCase()}`}
                  onClick={() => save.mutate({ flow, enabled: false })}
                >
                  Turn off
                </Button>
              ) : (
                <ConfirmButton
                  variant="outline"
                  size="sm"
                  disabled={save.isPending}
                  aria-label={`Turn on ${FLOW_CALLS[flow].toLowerCase()}`}
                  title={`Turn on ${FLOW_CALLS[flow].toLowerCase()}?`}
                  description="An agent on such a call can hear what is safe to tell the client, raise concerns, create follow-up tasks and suggest changes for approval."
                  confirm="Turn on"
                  onConfirm={() => save.mutate({ flow, enabled: true })}
                >
                  Turn on
                </ConfirmButton>
              ))}
          </li>
        ))}
      </ul>
      {!isAdmin && <p className="text-muted-foreground">Only an admin can change these.</p>}
      <FormError error={save.error} />
    </div>
  );
}
