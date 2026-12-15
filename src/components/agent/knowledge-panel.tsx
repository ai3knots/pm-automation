"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ConfirmButton } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { KNOWLEDGE_LIMITS, type KnowledgeEntryDto, type KnowledgeState } from "@/lib/knowledge";

const STATE: Record<KnowledgeState, string> = {
  draft: "Draft, not used",
  approved: "Approved",
  retired: "Retired, not used",
};

function Row({ entry, isAdmin }: { entry: KnowledgeEntryDto; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const [answer, setAnswer] = useState(entry.answer);
  const save = useMutation({
    mutationFn: (state: KnowledgeState) =>
      api("/knowledge", {
        method: "POST",
        body: { topic: entry.topic, audience: entry.audience, question: entry.question, answer, state },
      }),
    meta: { success: "Saved" },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["agent", "knowledge"] }),
  });
  const changed = answer.trim() !== entry.answer;
  return (
    <li className="flex flex-col gap-2 py-3">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{entry.question}</span>
        <span className="flex gap-2">
          {entry.audience === "staff" && <ToneBadge tone="idle">For the AI only</ToneBadge>}
          <ToneBadge tone={entry.state === "approved" ? "ours" : "idle"}>{STATE[entry.state]}</ToneBadge>
        </span>
      </span>
      <Textarea
        value={answer}
        onChange={(event) => setAnswer(event.target.value)}
        disabled={!isAdmin}
        maxLength={KNOWLEDGE_LIMITS.answer}
        rows={3}
        aria-label={`The answer to: ${entry.question}`}
      />
      {isAdmin && (
        <span className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={save.isPending || !answer.trim() || (entry.state === "approved" && !changed)}
            onClick={() => save.mutate("approved")}
          >
            {entry.state === "approved" ? "Approve the change" : "Approve"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={save.isPending || !answer.trim() || (entry.state === "draft" && !changed)}
            onClick={() => save.mutate("draft")}
          >
            Save as a draft
          </Button>
          {entry.state !== "retired" && (
            <Button type="button" variant="ghost" size="sm" disabled={save.isPending} onClick={() => save.mutate("retired")}>
              Retire
            </Button>
          )}
        </span>
      )}
      <FormError error={save.error} />
    </li>
  );
}

/**
 * What June and the AI may say about how the company works. Only approved entries are used: June
 * gets the client-safe ones in her knowledge base on the next voice push, the email writer at once.
 */
export function KnowledgePanel({ isAdmin }: { isAdmin: boolean }) {
  const knowledge = useQuery({
    queryKey: ["agent", "knowledge"],
    queryFn: () => api<KnowledgeEntryDto[]>("/knowledge"),
  });
  const queryClient = useQueryClient();
  const approveAll = useMutation({
    mutationFn: () => api<{ approved: number; left: number }>("/knowledge/approve-all", { method: "POST", body: {} }),
    meta: { success: "Approved" },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["agent", "knowledge"] }),
  });
  if (knowledge.error) return <FormError error={knowledge.error} />;
  if (!knowledge.data) return <Skeleton className="h-24" />;
  const entries = knowledge.data;
  const approved = entries.filter((e) => e.state === "approved").length;
  const drafts = entries.filter((e) => e.state === "draft").length;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="max-w-prose text-muted-foreground">
        June and the email writer explain how we work only with these words, and only the approved ones. Where nothing
        covers a question, they say the Project Manager will explain. {approved} of {entries.length} are approved.
        {entries.length === 0 && " First drafts: npm run voice -- knowledge seed."} After approving, run npm run voice --
        push so June has them.
      </p>
      {isAdmin && drafts > 0 && (
        <div>
          <ConfirmButton
            variant="outline"
            size="sm"
            disabled={approveAll.isPending}
            title={`Approve all ${drafts} drafts?`}
            description="June and the email writer will use each draft as it is written when a client asks how something works. Read them first: you can still edit or retire any of them afterwards."
            confirm="Approve all"
            onConfirm={() => approveAll.mutate()}
          >
            Approve all {drafts} drafts
          </ConfirmButton>
        </div>
      )}
      <FormError error={approveAll.error} />
      {entries.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold">All entries</summary>
          <ul className="divide-y">
            {entries.map((entry) => (
              <Row key={`${entry.id}:${entry.updatedAt}`} entry={entry} isAdmin={isAdmin} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
