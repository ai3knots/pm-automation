"use client";

import { useQuery } from "@tanstack/react-query";

import { FormDialog } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Skeleton } from "@/components/ui/skeleton";
import type { AgentPreview } from "@/lib/agent";
import { api } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/dates";
import { SCREEN_REASON_LABELS } from "@/lib/screen";

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="font-semibold">{title}</h3>
      {children}
    </div>
  );
}

const Nothing = ({ children }: { children: React.ReactNode }) => (
  <p className="text-muted-foreground">{children}</p>
);

function Preview({ projectId }: { projectId: string }) {
  const preview = useQuery({
    queryKey: ["projects", projectId, "agent-preview"],
    queryFn: () => api<AgentPreview>(`/projects/${projectId}/agent-preview`),
    // Always what an agent would get now, never what it would have got earlier.
    gcTime: 0,
  });
  if (preview.error) return <FormError error={preview.error} />;
  if (!preview.data) return <Skeleton className="h-64" />;
  const { context, withheld, welcome } = preview.data;
  const { team, book, etas } = context;

  return (
    <div className="flex flex-col gap-4 text-sm wrap-anywhere">
      {context.rules.needsPerson && (
        <p className="rounded-md border border-destructive/30 bg-alert-surface px-3 py-2 text-destructive">
          This relationship needs attention, so an agent does not call about it. A person should.
        </p>
      )}
      <Part title={welcome.ready ? "Ready for a welcome call" : "Not ready for a welcome call"}>
        <ul className="flex flex-col gap-0.5">
          {welcome.checks.map((check) => (
            <li key={check.label}>
              {check.ok ? "Done" : "To do"}: {check.label}
              {check.detail && `. ${check.detail}`}
            </li>
          ))}
        </ul>
      </Part>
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
      <Part title="Deliverables">
        {context.deliverables.length === 0 && <Nothing>None yet.</Nothing>}
        <ul className="flex flex-col gap-2">
          {context.deliverables.map((d, index) => (
            <li key={index}>
              {d.title}: {d.status}.{" "}
              {d.dueDate ? `Due ${formatDate(d.dueDate)}${d.overdue ? " (late)" : ""}.` : "No date to give."}
              {d.clientNextStep && ` Next step for the client: ${d.clientNextStep.replace(/\.$/, "")}.`}
              {d.revisionRounds &&
                ` Revision rounds used: ${d.revisionRounds.used}${
                  d.revisionRounds.unlimited || d.revisionRounds.allowed === null
                    ? " (unlimited)"
                    : ` of ${d.revisionRounds.allowed}`
                }.`}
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
export function AgentPreviewSection({ projectId }: { projectId: string }) {
  return (
    <Section title="Voice agent" description="What an agent would be allowed to know about this book.">
      <div>
        <FormDialog
          title="What a voice agent could say"
          trigger="Preview"
          variant="outline"
          size="sm"
          side
          wide
        >
          {() => <Preview projectId={projectId} />}
        </FormDialog>
      </div>
    </Section>
  );
}
