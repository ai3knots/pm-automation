"use client";

import Link from "next/link";
import { useId } from "react";

import { FormError } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { type PlanStep, STEP_OWNER_LABELS } from "@/lib/client-agent";
import { FACT_KIND_LABELS, factSourceHref } from "@/lib/client-facts";
import { formatDate, formatDateTime } from "@/lib/dates";
import type { WorkspaceDto } from "@/lib/workspace";

import { useWorkspaceChange } from "./use-workspace";

const quiet = "text-sm text-muted-foreground";

function Part({ title, actions, children }: { title: string; actions?: React.ReactNode; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <h2 id={id} className="font-heading font-semibold">
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Beside the chat: where things stand, the agent's plan and what it knows. */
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
  const switchId = useId();
  const { agent, facts, juneFacts, canManage, books } = data;
  const titles = new Map(books.map((b) => [b.id, b.bookTitle]));
  const steps = agent.steps.toSorted((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  const open = steps.filter((s) => !s.done);
  const done = steps.filter((s) => s.done);
  const row = (step: PlanStep) => (
    <li key={step.id} className="flex items-start gap-2 text-sm">
      <Checkbox
        aria-label={`Done: ${step.what}`}
        className="mt-0.5"
        checked={step.done}
        disabled={!canManage || change.isPending}
        onCheckedChange={(checked) => change.mutate({ action: "step", stepId: step.id, done: checked === true })}
      />
      <div className="flex min-w-0 flex-col">
        <span className={step.done ? "text-muted-foreground line-through wrap-anywhere" : "wrap-anywhere"}>{step.what}</span>
        <span className="text-xs text-muted-foreground">
          {STEP_OWNER_LABELS[step.who]}
          {step.bookId && titles.has(step.bookId) ? `, ${titles.get(step.bookId)}` : ""}
          {step.due ? `, by ${formatDate(step.due)}` : ""}
        </span>
        {step.why && !step.done && <span className="text-xs text-muted-foreground wrap-anywhere">{step.why}</span>}
      </div>
    </li>
  );

  return (
    <div className="flex min-w-0 flex-col divide-y">
      <FormError error={change.error} />

      <Part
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
      </Part>

      <Part title="Next steps">
        {open.length === 0 && <p className={quiet}>No open steps. Ask the chat to add one.</p>}
        {open.length > 0 && <ul className="flex flex-col gap-3">{open.map(row)}</ul>}
        {done.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Done ({done.length})</summary>
            <ul className="mt-3 flex flex-col gap-3">{done.map(row)}</ul>
          </details>
        )}
      </Part>

      {agent.waitingOn.length > 0 && (
        <Part title="Waiting on">
          <ul className="flex flex-col gap-1 text-sm">
            {agent.waitingOn.map((what) => (
              <li key={what} className="wrap-anywhere">
                {what}
              </li>
            ))}
          </ul>
        </Part>
      )}

      <Part title={facts.length > 0 ? `What it knows (${facts.length})` : "What it knows"}>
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
                {juneFacts.includes(fact.id) && (fact.confirmedBy ? " June knows this." : " June will know this once confirmed.")}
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
      </Part>

      {agent.instructions.length > 0 && (
        <Part title="Your standing instructions">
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
        </Part>
      )}
    </div>
  );
}
