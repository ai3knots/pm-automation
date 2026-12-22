"use client";

import Link from "next/link";
import { useId } from "react";

import { ProposalCard } from "@/components/agent/proposal-card";
import { FormError, SelectField } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { STEP_OWNER_LABELS } from "@/lib/client-agent";
import { FACT_KIND_LABELS, factSourceHref } from "@/lib/client-facts";
import { formatDate, formatDateTime } from "@/lib/dates";
import type { WorkspaceDto } from "@/lib/workspace";

import { useAgentAction, useWorkspaceChange } from "./use-workspace";
import { HeldCall } from "./waiting-actions";

const quiet = "text-sm text-muted-foreground";

/** Everything beside the chat: what waits for the PM, the agent's plan, and what has happened. */
export function WorkspacePanel({
  clientId,
  data,
  timeZone,
}: {
  clientId: string;
  data: WorkspaceDto;
  timeZone: string;
}) {
  const change = useWorkspaceChange(clientId);
  const act = useAgentAction(clientId);
  const switchId = useId();
  const { agent, facts, canManage, proposals, heldCalls, unfiled, activity, books } = data;
  const titles = new Map(books.map((b) => [b.id, b.bookTitle]));
  const waiting = proposals.length + heldCalls.length + unfiled.length + agent.questions.length;
  // Open steps first, soonest first; the finished ones after them.
  const steps = agent.steps.toSorted(
    (a, b) => Number(a.done) - Number(b.done) || (a.due ?? "9999").localeCompare(b.due ?? "9999"),
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <FormError error={change.error ?? act.error} />

      <Section
        title="Agent"
        actions={
          <label htmlFor={switchId} className="flex items-center gap-2 text-sm">
            {agent.on ? "On" : "Off"}
            <Switch
              id={switchId}
              checked={agent.on}
              disabled={!canManage || change.isPending}
              onCheckedChange={(on) => change.mutate({ action: "agent", on })}
            />
          </label>
        }
      >
        <p className={agent.summary ? "text-sm wrap-anywhere" : quiet}>
          {agent.summary || "It has not looked at this client yet. It will when something happens, or at the next daily check."}
        </p>
        {agent.bookLines.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm">
            {agent.bookLines.map((b) => (
              <li key={b.bookId} className="wrap-anywhere">
                <Link href={`/projects/${b.bookId}`} className="font-semibold hover:underline">
                  {titles.get(b.bookId) ?? "Book"}
                </Link>
                : {b.line}
              </li>
            ))}
          </ul>
        )}
        {agent.plannedAt && (
          <p className="text-xs text-muted-foreground">Updated {formatDateTime(agent.plannedAt, timeZone)}</p>
        )}
      </Section>

      <Section title={waiting ? `Waiting for you (${waiting})` : "Waiting for you"}>
        {waiting === 0 && <p className={quiet}>Nothing is waiting.</p>}
        {agent.questions.length > 0 && (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {agent.questions.map((q) => (
              <li key={q} className="wrap-anywhere">
                {q}
              </li>
            ))}
          </ul>
        )}
        {unfiled.map((mail) => (
          <div key={mail.id} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
            <p className="font-semibold wrap-anywhere">{mail.subject || "(no subject)"}</p>
            <p className={quiet}>Email of {formatDateTime(mail.occurredAt, timeZone)} is on no book.</p>
            <SelectField
              label="Put it on"
              noneLabel="Choose a book"
              options={books.map((b) => ({ value: b.id, label: b.bookTitle }))}
              value=""
              onChange={(bookId) => bookId && change.mutate({ action: "file_email", emailId: mail.id, bookId })}
            />
          </div>
        ))}
        {heldCalls.map((call) => (
          <HeldCall key={call.id} clientId={clientId} call={call} timeZone={timeZone} />
        ))}
        {proposals.map((proposal) => (
          <ProposalCard key={proposal.id} proposal={proposal} timeZone={timeZone} />
        ))}
      </Section>

      <Section title="Next steps">
        {steps.length === 0 && <p className={quiet}>No steps yet. Ask the chat to add one.</p>}
        <ul className="flex flex-col gap-2">
          {steps.map((step) => (
            <li key={step.id} className="flex items-start gap-2 text-sm">
              <Checkbox
                aria-label={`Done: ${step.what}`}
                className="mt-0.5"
                checked={step.done}
                disabled={!canManage || change.isPending}
                onCheckedChange={(done) => change.mutate({ action: "step", stepId: step.id, done: done === true })}
              />
              <div className="flex min-w-0 flex-col">
                <span className={step.done ? "text-muted-foreground line-through wrap-anywhere" : "wrap-anywhere"}>
                  {step.what}
                </span>
                <span className="text-xs text-muted-foreground">
                  {STEP_OWNER_LABELS[step.who]}
                  {step.bookId && titles.has(step.bookId) ? `, ${titles.get(step.bookId)}` : ""}
                  {step.due ? `, by ${formatDate(step.due)}` : ""}
                </span>
                {step.why && !step.done && <span className="text-xs text-muted-foreground wrap-anywhere">{step.why}</span>}
              </div>
            </li>
          ))}
        </ul>
        {agent.waitingOn.length > 0 && (
          <p className="text-sm wrap-anywhere">
            <span className="font-semibold">Waiting on: </span>
            {agent.waitingOn.join("; ")}
          </p>
        )}
      </Section>

      <Section title={facts.length > 0 ? `What it knows (${facts.length})` : "What it knows"}>
        {facts.length === 0 && <p className={quiet}>Nothing yet. It writes down what matters as things happen.</p>}
        <ul className="flex flex-col divide-y text-sm">
          {facts.map((fact) => (
            <li key={fact.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
              <p className="wrap-anywhere">{fact.text}</p>
              <p className="text-xs text-muted-foreground wrap-anywhere">
                {FACT_KIND_LABELS[fact.kind]}
                {fact.bookId && titles.has(fact.bookId) ? `, ${titles.get(fact.bookId)}` : ""}. From{" "}
                {fact.sources.map((source, i) => (
                  <span key={`${source.kind}-${source.id}`}>
                    {i > 0 && ", "}
                    <Link href={factSourceHref(clientId, source)} title={source.quote} className="underline underline-offset-4">
                      {source.label}
                    </Link>
                  </span>
                ))}
                . {fact.confirmedBy ? `Confirmed by ${fact.confirmedBy}.` : "Not confirmed yet."}
              </p>
              {canManage && (
                <div className="flex gap-1">
                  {!fact.confirmedBy && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Confirm: ${fact.text}`}
                      disabled={change.isPending}
                      onClick={() => change.mutate({ action: "confirm_fact", factId: fact.id })}
                    >
                      Confirm
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove: ${fact.text}`}
                    disabled={change.isPending}
                    onClick={() => change.mutate({ action: "remove_fact", factId: fact.id })}
                  >
                    Remove
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Section>

      {agent.instructions.length > 0 && (
        <Section title="Your standing instructions">
          <ul className="flex flex-col gap-2 text-sm">
            {agent.instructions.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-3">
                <span className="wrap-anywhere">
                  {i.text} <span className="text-xs text-muted-foreground">({i.by})</span>
                </span>
                {canManage && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ action: "forget", instructionId: i.id })}
                  >
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Recent activity">
        {activity.length === 0 && <p className={quiet}>Nothing yet.</p>}
        <ol className="flex flex-col divide-y text-sm">
          {activity.map((item) => (
            <li key={`${item.kind}-${item.id}`} className="flex items-start justify-between gap-3 py-2">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="wrap-anywhere">{item.text}</span>
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(item.at, timeZone)}
                  {item.bookTitle ? `, ${item.bookTitle}` : ""}
                </span>
              </div>
              {item.action?.undone && <Badge variant="outline">Undone</Badge>}
              {item.action?.undoable && canManage && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ path: `/ai-autopilot/actions/${item.action!.id}/undo` })}
                >
                  Undo
                </Button>
              )}
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}
