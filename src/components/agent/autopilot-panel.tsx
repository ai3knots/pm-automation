"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ConfirmButton } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  AI_DECISION_LABELS,
  AUTOPILOT_DESCRIPTIONS,
  AUTOPILOT_LABELS,
  AUTOPILOT_MODES,
  AUTOPILOT_NEVER,
  type AutopilotDto,
  type AutopilotKind,
  type AutopilotMode,
} from "@/lib/ai-autopilot";
import { FLOW_LABELS } from "@/lib/agent";
import { CALL_STATE_LABELS } from "@/lib/ai-calls";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

const MODE_LABELS: Record<AutopilotMode, string> = {
  off: "Off",
  suggest: "Suggest",
  auto: "Automatic",
};

export function AutopilotPanel({
  autopilot,
  isAdmin,
  timeZone,
}: {
  autopilot: AutopilotDto;
  isAdmin: boolean;
  timeZone: string;
}) {
  const queryClient = useQueryClient();
  const done = () => queryClient.invalidateQueries({ queryKey: ["agent"] });
  const master = useMutation({
    mutationFn: (enabled: boolean) => api("/ai-autopilot", { method: "PATCH", body: { enabled } }),
    meta: { success: "Master switch saved" },
    onSettled: done,
  });
  const mode = useMutation({
    mutationFn: ({ kind, next }: { kind: AutopilotKind; next: AutopilotMode }) =>
      api(`/ai-autopilot/kinds/${kind}`, { method: "PATCH", body: { mode: next } }),
    meta: { success: "Saved" },
    onSettled: done,
  });
  const book = useMutation({
    mutationFn: ({ projectId, handsOff }: { projectId: string; handsOff: boolean }) =>
      api(`/ai-autopilot/books/${projectId}`, { method: "PATCH", body: { handsOff } }),
    meta: { success: "Saved" },
    onSettled: done,
  });

  const undo = useMutation({
    mutationFn: (id: string) => api(`/ai-autopilot/actions/${id}/undo`, { method: "POST", body: {} }),
    meta: { success: "Undone" },
    onSettled: done,
  });

  const call = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "release" | "cancel" }) =>
      api(`/ai-autopilot/calls/${id}`, { method: "POST", body: { action } }),
    meta: { success: "Saved" },
    onSettled: done,
  });

  const [bookFilter, setBookFilter] = useState("");
  const { serverEnabled, aiEnabled, kinds, books, recent, calls } = autopilot;
  const live = autopilot.master && serverEnabled && aiEnabled;
  const handsOff = books.filter((b) => b.handsOff);
  const normalizedFilter = bookFilter.trim().toLowerCase();
  const filteredBooks = normalizedFilter
    ? books.filter((b) => b.bookTitle.toLowerCase().includes(normalizedFilter))
    : books;

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col items-start gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">Autopilot</span>
            <ToneBadge tone={live ? "ours" : "idle"}>{live ? "On" : "Off"}</ToneBadge>
          </span>
          <span className="text-muted-foreground">
            {!aiEnabled
              ? "The AI is switched off on this server, so it does nothing. AI_ENABLED turns it on."
              : !serverEnabled
                ? "The server does not allow the AI to act on its own, so it only suggests. AI_AUTONOMY turns that on."
                : autopilot.master
                  ? `Switched on by ${autopilot.masterSetBy}${autopilot.masterSetAt ? `, ${formatDateTime(autopilot.masterSetAt, timeZone)}` : ""}. Email and calls still go only to the allowed addresses and numbers.`
                  : "Switched off, so everything below waits for a person."}
          </span>
        </div>
        {isAdmin &&
          (autopilot.master ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={master.isPending}
              onClick={() => master.mutate(false)}
            >
              Stop the autopilot
            </Button>
          ) : (
            <ConfirmButton
              variant="outline"
              size="sm"
              disabled={master.isPending}
              title="Turn on the autopilot?"
              description="The AI will act without waiting for approval wherever a kind below is set to Automatic and the safety checks pass. It can send email to allowed addresses, change cards and owners, and queue calls."
              confirm="Turn on"
              onConfirm={() => master.mutate(true)}
            >
              Turn on the autopilot
            </ConfirmButton>
          ))}
      </div>

      <ul className="divide-y border-t">
        {kinds.map(({ kind, mode: current }) => (
          <li key={kind} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 max-w-prose flex-col gap-1">
              <span className="font-semibold">{AUTOPILOT_LABELS[kind]}</span>
              <span className="text-muted-foreground">{AUTOPILOT_DESCRIPTIONS[kind]}</span>
            </div>
            <ToggleGroup
              type="single"
              variant="outline"
              value={current}
              disabled={!isAdmin || mode.isPending}
              aria-label={AUTOPILOT_LABELS[kind]}
              onValueChange={(next) => next && mode.mutate({ kind, next: next as AutopilotMode })}
            >
              {AUTOPILOT_MODES.map((value) => (
                <ToggleGroupItem key={value} value={value}>
                  {MODE_LABELS[value]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </li>
        ))}
      </ul>
      {!isAdmin && <p className="text-muted-foreground">Only an admin can change these.</p>}

      <details>
        <summary className="cursor-pointer text-muted-foreground">
          What the AI can never do, whatever is set above
        </summary>
        <ul className="mt-2 list-disc pl-5">
          {AUTOPILOT_NEVER.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>

      <details>
        <summary className="cursor-pointer text-muted-foreground">
          Books the AI leaves alone ({handsOff.length})
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <Input
            type="search"
            value={bookFilter}
            onChange={(event) => setBookFilter(event.target.value)}
            placeholder="Filter books..."
            aria-label="Filter books the AI leaves alone"
            className="max-w-xs"
          />
          {filteredBooks.length === 0 ? (
            <p className="text-muted-foreground">No matching books.</p>
          ) : (
            <ul className="divide-y">
              {filteredBooks.map((b) => (
                <li key={b.projectId} className="flex items-center justify-between gap-3 py-2">
                  <span>{b.bookTitle}</span>
                  {isAdmin && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={book.isPending}
                      onClick={() => book.mutate({ projectId: b.projectId, handsOff: !b.handsOff })}
                    >
                      {b.handsOff ? "Hand back to the AI" : "Hands off"}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      <div className="flex flex-col gap-2">
        <span className="font-semibold">What the AI did</span>
        {[
          ["Today", autopilot.digest.today],
          ["Yesterday", autopilot.digest.yesterday],
        ].map(([title, day]) => {
          const d = day as AutopilotDto["digest"]["today"];
          return (
            <div key={title as string} className="flex flex-col gap-1">
              <span className="text-muted-foreground">{title as string}</span>
              {d.kinds.length === 0 ? (
                <p>Nothing.</p>
              ) : (
                <ul className="list-disc pl-5">
                  {d.kinds.map((k) => (
                    <li key={k.kind}>
                      {k.label}:{" "}
                      {[
                        k.done && `${k.done} done`,
                        k.waiting && `${k.waiting} waiting for a person`,
                        k.stopped && `${k.stopped} stopped by a safety check`,
                        k.failed && `${k.failed} failed`,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </li>
                  ))}
                </ul>
              )}
              {d.attention.length > 0 && (
                <ul className="list-disc pl-5 text-muted-foreground">
                  {d.attention.map((a, i) => (
                    <li key={i}>
                      To look at: {a.summary}
                      {a.bookTitle ? ` (${a.bookTitle})` : ""}
                      {a.reason ? `: ${a.reason}` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        <p className="text-muted-foreground">
          Waiting now: {autopilot.digest.today.waitingNow.suggestions} suggestion
          {autopilot.digest.today.waitingNow.suggestions === 1 ? "" : "s"},{" "}
          {autopilot.digest.today.waitingNow.heldCalls} held call
          {autopilot.digest.today.waitingNow.heldCalls === 1 ? "" : "s"}.
        </p>
      </div>

      {calls.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="font-semibold">Calls</span>
          <ul className="divide-y border-t">
            {calls.map((c) => (
              <li key={c.id} className="flex flex-col gap-0.5 py-2">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {FLOW_LABELS[c.flow]} ({c.bookTitle})
                    {c.attempt > 1 ? `, try ${c.attempt}` : ""}
                  </span>
                  {isAdmin && (c.state === "queued" || c.state === "held") && (
                    <span className="flex gap-2">
                      {c.state === "held" && (
                        <ConfirmButton
                          variant="outline"
                          size="sm"
                          disabled={call.isPending}
                          title="Release this call?"
                          description="June will ring the client’s number on record during call hours, as soon as the worker next runs."
                          confirm="Release"
                          onConfirm={() => call.mutate({ id: c.id, action: "release" })}
                        >
                          Release
                        </ConfirmButton>
                      )}
                      <ConfirmButton
                        variant="outline"
                        size="sm"
                        disabled={call.isPending}
                        title="Cancel this call?"
                        description={`June will not place the ${FLOW_LABELS[c.flow].toLowerCase()} for ${c.bookTitle}.`}
                        confirm="Cancel call"
                        confirmVariant="destructive"
                        onConfirm={() => call.mutate({ id: c.id, action: "cancel" })}
                      >
                        Cancel
                      </ConfirmButton>
                    </span>
                  )}
                </span>
                <span className="text-muted-foreground">
                  {CALL_STATE_LABELS[c.state]}
                  {c.reason ? `: ${c.reason}` : ""}. Between {formatDateTime(c.earliestAt, timeZone)} and{" "}
                  {formatDateTime(c.latestAt, timeZone)}.
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="font-semibold">What the AI did recently</span>
        {recent.length === 0 ? (
          <p className="text-muted-foreground">Nothing yet.</p>
        ) : (
          <ul className="divide-y border-t">
            {recent.map((action) => (
              <li key={action.id} className="flex flex-col gap-0.5 py-2">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {action.summary}
                    {action.bookTitle ? ` (${action.bookTitle})` : ""}
                  </span>
                  {action.undoable && (
                    <ConfirmButton
                      variant="outline"
                      size="sm"
                      disabled={undo.isPending}
                      title="Undo this AI action?"
                      description={`${action.summary}${action.bookTitle ? ` (${action.bookTitle})` : ""} will be reversed.`}
                      confirm="Undo"
                      confirmVariant="destructive"
                      onConfirm={() => undo.mutate(action.id)}
                    >
                      Undo
                    </ConfirmButton>
                  )}
                </span>
                <span className="text-muted-foreground">
                  {AI_DECISION_LABELS[action.decision]}
                  {action.reason ? `: ${action.reason}` : ""}. {formatDateTime(action.createdAt, timeZone)}
                  {action.undone ? ". Undone." : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <FormError error={master.error ?? mode.error ?? book.error ?? undo.error ?? call.error} />
    </div>
  );
}
