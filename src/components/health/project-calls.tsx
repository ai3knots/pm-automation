"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PhoneCall } from "lucide-react";
import { useState } from "react";

import { ConfirmButton, FormDialog } from "@/components/form-dialog";
import {
  FormError,
  SelectField,
  SubmitButton,
  TextField,
  ToggleField,
} from "@/components/form-fields";
import { ToneBadge, type Tone } from "@/components/status";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import type { ProjectCallDto, ProjectCallsDto } from "@/lib/account-work";
import { AGENT_FLOWS, FLOW_LABELS } from "@/lib/agent";
import type { CallState } from "@/lib/ai-calls";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

const STATES: Record<CallState, { label: string; tone: Tone }> = {
  queued: { label: "Waiting for call hours", tone: "ours" },
  held: { label: "Held for a person to release", tone: "theirs" },
  placed: { label: "Ringing or in progress", tone: "ours" },
  done: { label: "Done", tone: "done" },
  failed: { label: "Could not be placed", tone: "idle" },
  cancelled: { label: "Cancelled", tone: "idle" },
};

export function ScheduleForm({ projectId, onSaved }: { projectId: string; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState({ flow: "status_update", when: "soon", from: "", to: "" });
  const schedule = useMutation({
    mutationFn: () =>
      api(`/projects/${projectId}/calls`, {
        method: "POST",
        body: {
          flow: values.flow,
          ...(values.when === "soon" && { soon: true }),
          // Typed in the browser's own time.
          ...(values.when === "pick" && {
            earliestAt: values.from ? new Date(values.from).toISOString() : undefined,
            latestAt: values.to ? new Date(values.to).toISOString() : undefined,
          }),
        },
      }),
    meta: {
      success:
        values.when === "soon"
          ? "June is ringing the client, usually within a minute"
          : "Call scheduled. June rings when it is due and every check passes",
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects", projectId] }),
        queryClient.invalidateQueries({ queryKey: ["calls"] }),
      ]);
      onSaved();
    },
  });
  function set<K extends keyof typeof values>(name: K, value: (typeof values)[K]) {
    schedule.reset();
    setValues((current) => ({ ...current, [name]: value }));
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        schedule.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <SelectField
          label="Kind of call"
          value={values.flow}
          onChange={(value) => set("flow", value)}
          options={AGENT_FLOWS.map((value) => ({ value, label: FLOW_LABELS[value] }))}
        />
        <ToggleField
          label="When"
          value={values.when}
          onChange={(value) => set("when", value)}
          options={[
            { value: "soon", label: "Call now" },
            { value: "next", label: "Next business day" },
            { value: "pick", label: "Choose a time" },
          ]}
        />
        {values.when === "pick" && (
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <TextField
              label="From"
              type="datetime-local"
              required
              hint="In your computer’s time zone."
              value={values.from}
              onChange={(value) => set("from", value)}
            />
            <TextField
              label="Until"
              type="datetime-local"
              required
              value={values.to}
              onChange={(value) => set("to", value)}
            />
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          {values.when === "soon"
            ? "June rings straight away, whatever the time is for the client."
            : "June rings in call hours in the client’s own time zone, and at most once a day."}{" "}
          Do not call and whether the book is ready are always checked.
        </p>
        <FormError error={schedule.error} />
        <SubmitButton pending={schedule.isPending} pendingLabel={values.when === "soon" ? "Calling…" : "Scheduling…"} className="self-start">
          {values.when === "soon" ? "Call now" : "Schedule"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

function Call({
  call,
  projectId,
  timeZone,
  canDecide,
}: {
  call: ProjectCallDto;
  projectId: string;
  timeZone: string;
  canDecide: boolean;
}) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (action: "release" | "cancel") =>
      api(`/ai-autopilot/calls/${call.id}`, { method: "POST", body: { action } }),
    meta: { success: "Saved" },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["projects", projectId, "calls"] }),
  });
  const waiting = call.state === "queued" || call.state === "held";
  const state = STATES[call.state];
  return (
    <li className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{FLOW_LABELS[call.flow]}</span>
        <ToneBadge tone={state.tone}>{state.label}</ToneBadge>
      </div>
      <span className="text-xs text-muted-foreground tabular-nums">
        {formatDateTime(call.earliestAt, timeZone)} to {formatDateTime(call.latestAt, timeZone)} ({timeZone})
      </span>
      {(call.reason || call.approvedBy) && (
        <span className="text-xs wrap-anywhere text-muted-foreground">
          {call.reason}
          {call.approvedBy && !call.reason?.includes(call.approvedBy) && `. Approved by ${call.approvedBy}`}
        </span>
      )}
      {canDecide && waiting && (
        <div className="flex flex-wrap gap-2">
          {call.state === "held" && (
            <Button
              type="button"
              size="sm"
              disabled={change.isPending}
              onClick={() => change.mutate("release")}
            >
              Release
            </Button>
          )}
          <ConfirmButton
            size="sm"
            variant="outline"
            disabled={change.isPending}
            title="Cancel this call?"
            description="June will not ring for it. You can schedule another."
            confirm="Cancel call"
            onConfirm={() => change.mutate("cancel")}
          >
            Cancel
          </ConfirmButton>
        </div>
      )}
      <FormError error={change.error} />
    </li>
  );
}

/** June's calls for this book: what is waiting or was tried lately, and scheduling another. */
export function ProjectCalls({ projectId }: { projectId: string }) {
  const calls = useQuery({
    queryKey: ["projects", projectId, "calls"],
    queryFn: () => api<ProjectCallsDto>(`/projects/${projectId}/calls`),
  });
  if (calls.error) return <FormError error={calls.error} />;
  if (!calls.data) return <Skeleton className="h-16" />;
  const { canSchedule, timeZone } = calls.data;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Calls with June</h3>
        {canSchedule && (
          <FormDialog
            title="Schedule a call"
            variant="outline"
            size="sm"
            icon={<PhoneCall data-icon="inline-start" aria-hidden="true" />}
          >
            {(close) => <ScheduleForm projectId={projectId} onSaved={close} />}
          </FormDialog>
        )}
      </div>
      {calls.data.calls.length === 0 ? (
        <p className="text-muted-foreground">None scheduled.</p>
      ) : (
        <ul className="divide-y">
          {calls.data.calls.map((call) => (
            <Call
              key={call.id}
              call={call}
              projectId={projectId}
              timeZone={timeZone}
              canDecide={canSchedule}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
