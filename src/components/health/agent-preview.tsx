"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CircleCheck, CircleDashed } from "lucide-react";
import Link from "next/link";

import { ConfirmButton, FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import type { AgentPreview } from "@/lib/agent";
import type { ClientMemoryDto } from "@/lib/ai-memory";
import type { ReadinessCheck } from "@/lib/call-review";
import { api } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/dates";
import { SCREEN_REASON_LABELS } from "@/lib/screen";

import { ProjectCalls } from "./project-calls";

/** Where a check that has not passed is put right, by its label (see agent/readiness.ts). */
function fixFor(label: string, projectId: string, clientId: string) {
  const book = `/projects/${projectId}`;
  const fixes: Record<string, [string, string]> = {
    "Do not call is off": [`/clients/${clientId}`, "Open the client"],
    "Handoff confirmed": [`${book}/handoff`, "Open the handoff"],
    "Every sales promise decided": [`${book}/handoff`, "Decide the promises"],
    "Cover form received": [`${book}/briefs/cover_design`, "Open the cover brief"],
    "A brief form has been sent": [`${book}/briefs`, "Open the briefs"],
    "Something is left to ask": [`${book}/briefs`, "Open the briefs"],
    "Earlier answers are filed": [`/clients/${clientId}`, "Decide them"],
  };
  return fixes[label] ?? null;
}

function Checks({ checks, projectId, clientId }: { checks: ReadinessCheck[]; projectId: string; clientId: string }) {
  return (
    <ul className="flex flex-col gap-1">
      {checks.map((check) => {
        const fix = check.ok ? null : fixFor(check.label, projectId, clientId);
        return (
          <li key={check.label} className="flex items-start gap-2">
            {check.ok ? (
              <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-done" />
            ) : (
              <CircleDashed aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
            )}
            <span>
              <span className="sr-only">{check.ok ? "Done: " : "To do: "}</span>
              {check.label}
              {check.detail && `. ${check.detail}`}
              {fix && (
                <>
                  {". "}
                  <Link className="text-primary underline underline-offset-4" href={fix[0]}>
                    {fix[1]}
                  </Link>
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="font-semibold">{title}</h3>
      {children}
    </div>
  );
}

/** What June remembers about this client between calls. Every note was approved by a person. */
function Memories({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const notes = useQuery({
    queryKey: ["projects", projectId, "memories"],
    queryFn: () => api<ClientMemoryDto[]>(`/projects/${projectId}/memories`),
    gcTime: 0,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/memories/${id}`, { method: "DELETE" }),
    meta: { success: "Removed. June no longer uses it." },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["projects", projectId, "memories"] }),
  });
  if (notes.error) return <FormError error={notes.error} />;
  if (!notes.data) return <Skeleton className="h-8" />;
  return (
    <Part title="What June remembers about the client">
      {notes.data.length === 0 && <Nothing>Nothing yet. Notes appear here once a person approves them.</Nothing>}
      <ul className="flex flex-col gap-2">
        {notes.data.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {m.note}{" "}
              <span className="text-muted-foreground">
                Approved by {m.approvedBy}{m.bookTitle ? `, from a call about ${m.bookTitle}` : ""}. Kept until {formatDate(m.expiresAt.slice(0, 10))}.
              </span>
            </span>
            <ConfirmButton
              variant="outline"
              size="sm"
              disabled={remove.isPending}
              title="Remove this memory?"
              description="June will no longer use this note on future calls."
              confirm="Remove"
              onConfirm={() => remove.mutate(m.id)}
            >
              Remove
            </ConfirmButton>
          </li>
        ))}
      </ul>
      <FormError error={remove.error} />
    </Part>
  );
}

const Nothing = ({ children }: { children: React.ReactNode }) => (
  <p className="text-muted-foreground">{children}</p>
);

function Preview({ projectId, clientId }: { projectId: string; clientId: string }) {
  const preview = useQuery({
    queryKey: ["projects", projectId, "agent-preview"],
    queryFn: () => api<AgentPreview>(`/projects/${projectId}/agent-preview`),
    // Always what an agent would get now, never what it would have got earlier.
    gcTime: 0,
  });
  if (preview.error) return <FormError error={preview.error} />;
  if (!preview.data) return <Skeleton className="h-64" />;
  const { context, withheld, welcome, briefs } = preview.data;
  const { team, book, etas } = context;

  return (
    <div className="flex flex-col gap-4 text-sm wrap-anywhere">
      {context.rules.needsPerson && (
        <Alert variant="destructive" className="border-destructive/30 bg-alert-surface">
          <AlertTriangle aria-hidden="true" />
          <AlertTitle>
            This relationship needs attention, so an agent does not call about it. A person should.
          </AlertTitle>
        </Alert>
      )}
      <Part title={welcome.ready ? "Ready for a welcome call" : "Not ready for a welcome call"}>
        <Checks checks={welcome.checks} projectId={projectId} clientId={clientId} />
      </Part>
      <Part title={briefs.ready ? "Ready for a brief-gathering call" : "Not ready for a brief-gathering call"}>
        <Checks checks={briefs.checks} projectId={projectId} clientId={clientId} />
      </Part>
      <Memories projectId={projectId} />
      {withheld.length > 0 && (
        <Part title="Held back: reword these if the client should hear them">
          <ul className="list-disc pl-5">
            {withheld.map((item, index) => (
              <li key={index}>
                {item.where}: reads like {item.reasons.map((r) => SCREEN_REASON_LABELS[r]).join(" and ")}.
              </li>
            ))}
          </ul>
        </Part>
      )}
      <Part title="The book">
        <p>
          {context.book.title}
          {context.book.genre && ` (${context.book.genre})`}, for {context.client.name}. Stage:{" "}
          {context.stage}. State: {context.state}.
        </p>
        <p>
          Project Manager: {team.projectManager ?? "not assigned"}. Account Manager:{" "}
          {team.accountManager ?? "not assigned"}.
        </p>
        <p>
          Manuscript: {book.manuscriptStatus ?? "not recorded"}. Cover questionnaire:{" "}
          {book.coverQuestionnaire ?? "none expected"}.
        </p>
        <p>
          Publishing on: {book.platforms.join(", ") || "not recorded"}. Preferred channel:{" "}
          {context.client.preferredChannel ?? "not recorded"}.
        </p>
        <p>
          Client’s target date:{" "}
          {book.targetDate
            ? `${formatDate(book.targetDate.date)}${book.targetDate.reason ? `, ${book.targetDate.reason}` : ""}${book.targetDate.tight ? " (tight)" : ""}`
            : "none to give"}
          . Editorial review: {etas.editorialReview ? formatDate(etas.editorialReview) : "no date"}.
          Cover concept: {etas.coverConcept ? formatDate(etas.coverConcept) : "no date"}.
        </p>
      </Part>
      <Part title="Agreed services">
        <p>{context.services.agreed.join(", ") || "None recorded."}</p>
        {context.services.notAgreed.length > 0 && <p>Not agreed: {context.services.notAgreed.join("; ")}.</p>}
      </Part>
      <Part title="Plans">
        {context.plans.length === 0 && <Nothing>None recorded.</Nothing>}
        <ul className="flex flex-col gap-1">
          {context.plans.map((plan, index) => (
            <li key={index}>
              {plan.name}
              {plan.formats.length > 0 && ` (${plan.formats.join(", ")})`}:{" "}
              {plan.included.length > 0
                ? plan.included.join("; ")
                : "name only, as no lines about what it includes have been cleared."}
            </li>
          ))}
        </ul>
      </Part>
      <Part title="Client work">
        {context.deliverables.length === 0 && <Nothing>None yet.</Nothing>}
        <ul className="flex flex-col gap-2">
          {context.deliverables.map((d, index) => (
            <li key={index}>
              {d.title}: {d.status}.{" "}
              {d.dueDate ? `Due ${formatDate(d.dueDate)}${d.overdue ? " (late)" : ""}.` : "No date to give."}
              {d.clientNextStep && ` Next step for the client: ${d.clientNextStep.replace(/\.$/, "")}.`}
            </li>
          ))}
        </ul>
      </Part>
      <Part title="Recent updates">
        {context.recentUpdates.length === 0 && <Nothing>No client-safe entries.</Nothing>}
        <ul className="flex flex-col gap-1">
          {context.recentUpdates.map((update, index) => (
            <li key={index}>
              {formatDateTime(update.occurredAt, context.timeZone)}: {update.summary}
            </li>
          ))}
        </ul>
      </Part>
      {[
        ["Waiting on the client", context.clientActions],
        ["Already told us", context.knownAnswers.map((k) => `${k.topic}: ${k.answer}`)],
        ["Settled with them", context.agreed.map((a) => a.what)],
        ["Said they would do", context.clientToDo.map((a) => a.what)],
        ["Hoping for, to ask about", context.hopes],
        ["Worries to raise gently", context.concernsToRaise],
      ].map(([title, items]) => (
        <Part key={title as string} title={title as string}>
          {items.length === 0 && <Nothing>Nothing.</Nothing>}
          <ul className="list-disc pl-5">
            {(items as string[]).map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Part>
      ))}
      <Part title="Promises it may repeat">
        {context.promises.length === 0 && <Nothing>None cleared on the handoff.</Nothing>}
        <ul className="list-disc pl-5">
          {context.promises.map((promise) => (
            <li key={promise}>{promise}</li>
          ))}
        </ul>
      </Part>
      <p className="text-muted-foreground">
        An agent never gets internal notes, tasks, raw concerns, health ratings, prices, files or
        staff contact details, and never brings up extra services itself.
      </p>
    </div>
  );
}

/** Lets staff read what a voice agent would be given, before any agent exists to use it. */
export function AgentPreviewSection({ projectId, clientId }: { projectId: string; clientId: string }) {
  return (
    <Section title="Voice agent" description="What an agent would be allowed to know about this book, and its calls.">
      <ProjectCalls projectId={projectId} />
      <div>
        <FormDialog
          title="What a voice agent could say"
          trigger="Preview"
          variant="outline"
          size="sm"
          side
          wide
        >
          {() => <Preview projectId={projectId} clientId={clientId} />}
        </FormDialog>
      </div>
    </Section>
  );
}
