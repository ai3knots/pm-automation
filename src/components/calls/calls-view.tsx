"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Phone, PhoneCall, PhoneOff } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ConfirmButton, FormDialog } from "@/components/form-dialog";
import { FormError, SelectField, SubmitButton, TextField, ToggleField } from "@/components/form-fields";
import { ScheduleForm } from "@/components/health/project-calls";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { ToneBadge } from "@/components/status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { FLOW_LABELS } from "@/lib/agent";
import { api } from "@/lib/api";
import { AGENT_NAMES, type CallLineDto, type CallLogDto, type CallsDto, type LiveCallDto, type UpcomingCallDto } from "@/lib/calls";
import { formatDateTime } from "@/lib/dates";

type Show = "all" | "agent" | "team" | "missed";

function useCallChange(path: string, method: "POST" | "PATCH" = "POST") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api(path, { method, body }),
    meta: { success: "Saved" },
    onSettled: () => {
      for (const key of ["calls", "projects", "agent"]) queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
}

function Who({ clientId, clientName, bookTitle }: { clientId: string; clientName: string; bookTitle: string | null }) {
  return (
    <span className="wrap-anywhere">
      <Link href={`/clients/${clientId}`} className="font-medium hover:underline">
        {clientName}
      </Link>
      {bookTitle && <span className="text-muted-foreground">, {bookTitle}</span>}
    </span>
  );
}

function LiveCall({ call, timeZone }: { call: LiveCallDto; timeZone: string }) {
  const stop = useCallChange(`/agent-sessions/${call.sessionId}`, "PATCH");
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{FLOW_LABELS[call.flow]}</span>
          <ToneBadge tone="ours">In progress</ToneBadge>
        </span>
        <Who {...call} />
        <span className="text-muted-foreground">
          {AGENT_NAMES[call.flow]}, since {formatDateTime(call.startedAt, timeZone)}
        </span>
        <FormError error={stop.error} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline">
          <Link href={`/calls/${call.sessionId}`}>Open</Link>
        </Button>
        {call.canManage && (
          <ConfirmButton
            size="sm"
            variant="outline"
            disabled={stop.isPending}
            title="Stop this call?"
            description="June can no longer read or save anything. The line itself may stay open until one side hangs up, because ElevenLabs gives us no way to cut it."
            confirm="Stop June"
            onConfirm={() => stop.mutate({ action: "stop" })}
          >
            Stop June
          </ConfirmButton>
        )}
      </div>
    </li>
  );
}

function MoveForm({ id, onSaved }: { id: string; onSaved: () => void }) {
  const move = useCallChange(`/ai-autopilot/calls/${id}`);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        move.mutate(
          { action: "move", earliestAt: new Date(from).toISOString(), latestAt: new Date(to).toISOString() },
          { onSuccess: onSaved },
        );
      }}
    >
      <FieldGroup className="gap-4">
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <TextField label="From" type="datetime-local" required hint="In your computer’s time zone." value={from} onChange={setFrom} />
          <TextField label="Until" type="datetime-local" required value={to} onChange={setTo} />
        </div>
        <FormError error={move.error} />
        <SubmitButton pending={move.isPending} pendingLabel="Saving…" className="self-start">
          Save
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

function UpcomingCall({ call }: { call: UpcomingCallDto }) {
  const change = useCallChange(`/ai-autopilot/calls/${call.id}`);
  const held = call.state === "held";
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{FLOW_LABELS[call.flow]}</span>
          <ToneBadge tone={held ? "alert" : "ours"}>{held ? "Needs your approval" : "Scheduled"}</ToneBadge>
        </span>
        <Who {...call} />
        <span className="tabular-nums">
          {formatDateTime(call.earliestAt, call.timeZone)} to {formatDateTime(call.latestAt, call.timeZone)}
          <span className="text-muted-foreground"> (client’s time, {call.timeZone})</span>
        </span>
        <span className="wrap-anywhere text-muted-foreground">
          {AGENT_NAMES[call.flow]}, to {call.phone ?? "no number on record"}
          {call.approvedBy ? `. Approved by ${call.approvedBy}` : ""}
        </span>
        {call.reason && !(call.approvedBy && call.reason.endsWith(call.approvedBy)) && (
          <span className="wrap-anywhere text-muted-foreground">{call.reason}</span>
        )}
        {call.blocker && (
          <span className="wrap-anywhere text-destructive">Will not ring as things stand: {call.blocker}</span>
        )}
        <FormError error={change.error} />
      </div>
      {call.canManage && (
        <div className="flex flex-wrap gap-2">
          {held && (
            <Button type="button" size="sm" disabled={change.isPending} onClick={() => change.mutate({ action: "release" })}>
              Approve
            </Button>
          )}
          <FormDialog title="Change the time" trigger="Change time" variant="outline" size="sm">
            {(close) => <MoveForm id={call.id} onSaved={close} />}
          </FormDialog>
          <ConfirmButton
            size="sm"
            variant="outline"
            disabled={change.isPending}
            title="Cancel this call?"
            description="June will not ring for it. You can schedule another."
            confirm="Cancel call"
            onConfirm={() => change.mutate({ action: "cancel" })}
          >
            Cancel
          </ConfirmButton>
        </div>
      )}
    </li>
  );
}

function Points({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <h4 className="font-medium">{title}</h4>
      <ul className="list-disc pl-5 text-muted-foreground">
        {items.map((item) => (
          <li key={item} className="wrap-anywhere">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PastCall({ call, timeZone }: { call: CallLogDto; timeZone: string }) {
  const [open, setOpen] = useState(false);
  const more = call.agreed.length + call.promised.length + call.open.length > 0;
  const Icon = call.missed ? PhoneOff : Phone;
  const by = call.flow ? AGENT_NAMES[call.flow] : (call.who ?? "The team");
  return (
    <li className="flex items-start gap-3 py-3 text-sm first:pt-0 last:pb-0">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{call.flow ? FLOW_LABELS[call.flow] : "Call by the team"}</span>
          <ToneBadge tone={call.missed ? "idle" : "done"}>{call.outcome}</ToneBadge>
        </span>
        <Who {...call} />
        <span className="text-muted-foreground tabular-nums">
          {formatDateTime(call.at, timeZone)}, {by}
          {call.minutes !== null && `, about ${call.minutes} min`}
        </span>
        {call.summary && <p className="max-w-prose wrap-anywhere whitespace-pre-wrap">{call.summary}</p>}
        {open && (
          <div className="flex max-w-prose flex-col gap-3 pt-1">
            <Points title="Confirmed" items={call.agreed} />
            <Points title="We said we would" items={call.promised} />
            <Points title="Still open" items={call.open} />
          </div>
        )}
        {(more || call.sessionId) && (
          <div className="flex flex-wrap gap-2 pt-1">
            {more && (
              <Button type="button" size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? "Show less" : "What came of it"}
              </Button>
            )}
            {call.sessionId && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/calls/${call.sessionId}`}>Transcript and report</Link>
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function Schedule({ books, onSaved }: { books: CallsDto["books"]; onSaved: () => void }) {
  const [projectId, setProjectId] = useState(books[0].projectId);
  const book = books.find((b) => b.projectId === projectId);
  return (
    <div className="flex flex-col gap-4">
      <SelectField
        label="Client and book"
        value={projectId}
        onChange={setProjectId}
        options={books.map((b) => ({ value: b.projectId, label: `${b.clientName}, ${b.bookTitle}` }))}
      />
      {book && !book.hasPhone && <FormError error={`There is no phone number on ${book.clientName}’s record.`} />}
      <ScheduleForm key={projectId} projectId={projectId} onSaved={onSaved} />
    </div>
  );
}

export function CallsView({ timeZone, isAdmin }: { timeZone: string; isAdmin: boolean }) {
  const [show, setShow] = useState<Show>("all");
  const calls = useQuery({ queryKey: ["calls"], queryFn: () => api<CallsDto>("/calls"), refetchInterval: 15_000 });
  const line = useQuery({ queryKey: ["calls", "line"], queryFn: () => api<CallLineDto>("/calls/line"), refetchInterval: 60_000 });
  const data = calls.data;
  const log = data?.log.filter((c) => show === "all" || (show === "missed" ? c.missed : c.by === show && !c.missed)) ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Calls"
        description="Every call with your clients: live, coming up and done."
        actions={
          data &&
          data.books.length > 0 && (
            <FormDialog
              title="Schedule a call"
              trigger="Schedule a call"
              icon={<PhoneCall data-icon="inline-start" aria-hidden="true" />}
            >
              {(close) => <Schedule books={data.books} onSaved={close} />}
            </FormDialog>
          )
        }
      />
      <FormError error={calls.error} />
      {line.data && line.data.problems.length > 0 && (
        <Alert>
          <PhoneOff aria-hidden="true" />
          <AlertTitle>Calls cannot go out right now</AlertTitle>
          <AlertDescription>
            {line.data.problems.map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
            <p>Scheduled calls wait, and are dropped if their time passes first.</p>
          </AlertDescription>
        </Alert>
      )}
      {!data && !calls.error && <Skeleton className="h-60" />}
      {data && (
        <>
          {data.live.length > 0 && (
            <Section title="On the line now">
              <ul className="divide-y">
                {data.live.map((call) => (
                  <LiveCall key={call.sessionId} call={call} timeZone={timeZone} />
                ))}
              </ul>
            </Section>
          )}
          <Section title="Coming up">
            {data.upcoming.length === 0 ? (
              <EmptyState icon={CalendarClock} title="No calls scheduled." />
            ) : (
              <ul className="divide-y">
                {data.upcoming.map((call) => (
                  <UpcomingCall key={call.id} call={call} />
                ))}
              </ul>
            )}
          </Section>
          <Section
            title="Call log"
            actions={
              <ToggleField
                label="Show"
                value={show}
                onChange={(value) => setShow(value as Show)}
                options={[
                  { value: "all", label: "All" },
                  { value: "agent", label: "June" },
                  { value: "team", label: "Team" },
                  { value: "missed", label: "Did not happen" },
                ]}
              />
            }
          >
            {log.length === 0 ? (
              <EmptyState icon={Phone} title="No calls here yet." />
            ) : (
              <ul className="divide-y">
                {log.map((call) => (
                  <PastCall key={call.id} call={call} timeZone={timeZone} />
                ))}
              </ul>
            )}
          </Section>
          <Section
            title="Agents and number"
            description={line.data?.number ? `Calls go out from ${line.data.number}.` : undefined}
            actions={
              isAdmin && (
                <Button asChild size="sm" variant="outline">
                  <Link href="/settings">Settings</Link>
                </Button>
              )
            }
          >
            <ul className="divide-y text-sm">
              {data.agents.map(({ flow, on }) => (
                <li key={flow} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span>{AGENT_NAMES[flow]}</span>
                  <ToneBadge tone={on ? "done" : "idle"}>{on ? "On" : "Off"}</ToneBadge>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
    </div>
  );
}
