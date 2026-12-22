"use client";

import Link from "next/link";
import { useId, useState } from "react";

import { DueDate } from "@/components/due-date";
import { ProblemBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { type TodayClient, type TodayDto, waitingWords } from "@/lib/today";

/** How many clients, and of each client's own steps, are open at first. */
const CLIENTS_FIRST = 5;
const STEPS_FIRST = 2;

function Client({ client }: { client: TodayClient }) {
  const nameId = useId();
  const words = waitingWords(client.waiting);
  const more = client.steps.length - STEPS_FIRST;
  const href = `/clients/${client.id}`;
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-3 rounded-lg border bg-card p-3 text-sm">
      <div className="flex min-w-0 grow basis-64 flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <Link id={nameId} href={href} className="text-base font-semibold wrap-anywhere hover:underline">
            {client.name}
          </Link>
          <span className="text-muted-foreground wrap-anywhere">
            {client.books.map((b) => b.bookTitle).join(", ")}
          </span>
        </div>
        {client.concerns.map((concern) => (
          <p key={concern.id} className="flex flex-wrap items-center gap-2">
            <ProblemBadge>Major concern</ProblemBadge>
            <Link href={`/projects/${concern.projectId}`} className="wrap-anywhere hover:underline">
              {concern.summary}
            </Link>
          </p>
        ))}
        {client.steps.slice(0, STEPS_FIRST).map((step) => (
          <p key={step.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="wrap-anywhere">{step.what}</span>
            <DueDate date={step.due} overdue={step.overdue} dueToday={!step.overdue} />
          </p>
        ))}
        {more > 0 && (
          <p className="text-muted-foreground">
            {more} more {more === 1 ? "step" : "steps"} due
          </p>
        )}
        {words && <p className="text-muted-foreground">{words}</p>}
      </div>
      <Button asChild size="sm" variant="outline">
        <Link href={href} aria-describedby={nameId}>
          Open
        </Link>
      </Button>
    </li>
  );
}

/** What waits for the person, client by client, the most urgent first. */
export function ClientNeeds({ data }: { data: TodayDto }) {
  const [all, setAll] = useState(false);
  const { clients, quiet } = data;
  const left = clients.length - CLIENTS_FIRST;
  return (
    <section aria-label="Needs you" className="flex flex-col gap-3">
      <h2 className="font-heading text-lg font-semibold">
        {clients.length
          ? `${clients.length} ${clients.length === 1 ? "client needs" : "clients need"} you`
          : quiet
            ? "No client needs you now"
            : "No clients yet"}
      </h2>
      {clients.length > 0 && (
        <ul className="flex flex-col gap-3">
          {(all ? clients : clients.slice(0, CLIENTS_FIRST)).map((client) => (
            <Client key={client.id} client={client} />
          ))}
        </ul>
      )}
      {!all && left > 0 && (
        <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setAll(true)}>
          Show {left} more
        </Button>
      )}
    </section>
  );
}
