"use client";

import Link from "next/link";
import { useState } from "react";

import { ProposalCard } from "@/components/agent/proposal-card";
import { HistoryRow } from "@/components/clients/history-item";
import { FormError, SelectField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/dates";
import type { WorkspaceDto } from "@/lib/workspace";

import { useWorkspaceChange } from "./use-workspace";
import { AgentQuestion, HeldCall } from "./waiting-actions";

/** How many waiting things are open at first. The rest are one click away. */
const FIRST = 3;

export const waitingCount = ({ agent, unfiled, heldCalls, proposals }: WorkspaceDto) =>
  agent.questions.length + unfiled.length + heldCalls.length + proposals.length;

/** What waits for the PM: the agent's questions first, then what the client is waiting for. */
function Waiting({ clientId, data, timeZone }: { clientId: string; data: WorkspaceDto; timeZone: string }) {
  const change = useWorkspaceChange(clientId);
  const [all, setAll] = useState(false);
  const { agent, books, canManage } = data;
  const titles = new Map(books.map((b) => [b.id, b.bookTitle]));
  const card = "rounded-lg border bg-card p-3";
  const rows = [
    ...agent.questions.map((q) => (
      <AgentQuestion
        key={q.id}
        clientId={clientId}
        question={q}
        bookTitle={q.bookId ? titles.get(q.bookId) : undefined}
        canManage={canManage}
      />
    )),
    ...data.unfiled.map((mail) => (
      <div key={mail.id} className={`${card} flex flex-col gap-2 text-sm`}>
        <p className="font-semibold wrap-anywhere">{mail.subject || "(no subject)"}</p>
        <p className="text-muted-foreground">Email of {formatDateTime(mail.occurredAt, timeZone)} is on no book.</p>
        <SelectField
          label="Put it on"
          noneLabel="Choose a book"
          options={books.map((b) => ({ value: b.id, label: b.bookTitle }))}
          value=""
          onChange={(bookId) => bookId && change.mutate({ action: "file_email", emailId: mail.id, bookId })}
        />
      </div>
    )),
    ...data.heldCalls.map((call) => <HeldCall key={call.id} clientId={clientId} call={call} timeZone={timeZone} />),
    ...data.proposals
      .toSorted((a, b) => Number(b.kind === "email_draft") - Number(a.kind === "email_draft"))
      .map((proposal) => (
        <div key={proposal.id} className={card}>
          <ProposalCard proposal={proposal} timeZone={timeZone} />
        </div>
      )),
  ];
  return (
    <section aria-label="Needs you" className="flex flex-col gap-3">
      <h2 className="font-heading font-semibold">{rows.length ? `Needs you (${rows.length})` : "Nothing needs you"}</h2>
      <FormError error={change.error} />
      {all ? rows : rows.slice(0, FIRST)}
      {!all && rows.length > FIRST && (
        <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setAll(true)}>
          Show all {rows.length}
        </Button>
      )}
    </section>
  );
}

/** What a new chat opens with, straight from the record, so it costs no AI. */
export function ChatOpening({ clientId, data, timeZone }: { clientId: string; data: WorkspaceDto; timeZone: string }) {
  const { recent, books, canManage } = data;
  const titles = new Map(books.map((b) => [b.id, b.bookTitle]));
  return (
    <div className="flex flex-col gap-6">
      <section aria-label={`Since ${recent.since}`} className="flex flex-col">
        <h2 className="font-heading font-semibold">Since {recent.since}</h2>
        {recent.items.length === 0 && <p className="mt-1 text-sm text-muted-foreground">Nothing new.</p>}
        <ol className="divide-y">
          {recent.items.map((item) => (
            <HistoryRow
              key={`${item.kind}-${item.id}`}
              clientId={clientId}
              item={item}
              bookTitle={item.bookId ? titles.get(item.bookId) : undefined}
              timeZone={timeZone}
              canUndo={canManage}
              brief
            />
          ))}
        </ol>
        {recent.more > 0 && (
          <Link href={`/clients/${clientId}?tab=history`} className="text-sm text-primary underline underline-offset-4">
            See everything in History
          </Link>
        )}
      </section>
      <Waiting clientId={clientId} data={data} timeZone={timeZone} />
    </div>
  );
}
