"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ConfirmButton } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { MEMORY_LIMITS, type QuestionHelpDto } from "@/lib/ai-memory";
import { api } from "@/lib/api";

const STATUS: Record<QuestionHelpDto["status"], string> = {
  none: "No explanation",
  draft: "Draft, not used on calls",
  approved: "Approved",
};

function Row({ item, isAdmin }: { item: QuestionHelpDto; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(item.text ?? "");
  const save = useMutation({
    mutationFn: (approve: boolean) =>
      api("/question-help", { method: "POST", body: { briefType: item.briefType, field: item.field, text, approve } }),
    meta: { success: "Saved" },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["agent", "question-help"] }),
  });
  const changed = text.trim() !== (item.text ?? "");
  return (
    <li className="flex flex-col gap-2 py-3">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{item.question}</span>
        <ToneBadge tone={item.status === "approved" ? "ours" : "idle"}>{STATUS[item.status]}</ToneBadge>
      </span>
      <Textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        disabled={!isAdmin}
        maxLength={MEMORY_LIMITS.helpChars}
        rows={2}
        aria-label={`What ${item.question} means`}
      />
      {isAdmin && (
        <span className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={save.isPending || !text.trim() || (item.status === "approved" && !changed)}
            onClick={() => save.mutate(true)}
          >
            {item.status === "approved" ? "Approve the change" : "Approve"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={save.isPending || !text.trim() || !changed}
            onClick={() => save.mutate(false)}
          >
            Save as a draft
          </Button>
        </span>
      )}
      <FormError error={save.error} />
    </li>
  );
}

/** What June says when a client asks what a brief question means. Only approved wording is ever used. */
export function QuestionHelpPanel({ isAdmin }: { isAdmin: boolean }) {
  const help = useQuery({
    queryKey: ["agent", "question-help"],
    queryFn: () => api<QuestionHelpDto[]>("/question-help"),
  });
  const queryClient = useQueryClient();
  const approveAll = useMutation({
    mutationFn: () => api<{ approved: number; left: number }>("/question-help/approve-all", { method: "POST", body: {} }),
    meta: { success: "Approved" },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["agent", "question-help"] }),
  });
  if (help.error) return <FormError error={help.error} />;
  if (!help.data) return <Skeleton className="h-24" />;
  const groups = [...new Set(help.data.map((h) => h.brief))];
  const approved = help.data.filter((h) => h.status === "approved").length;
  const drafts = help.data.filter((h) => h.status === "draft").length;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="max-w-prose text-muted-foreground">
        June gives these explanations when a client asks what a question means, and only the approved ones. Where there is
        none she says the team will explain. {approved} of {help.data.length} are approved. Edit any explanation below
        and approve it when ready for June to use.
      </p>
      {isAdmin && drafts > 0 && (
        <div>
          <ConfirmButton
            variant="outline"
            size="sm"
            disabled={approveAll.isPending}
            title={`Approve all ${drafts} drafts?`}
            description="June will say each draft as it is written when a client asks what a question means. Read them first: you can still edit any of them afterwards."
            confirm="Approve all"
            onConfirm={() => approveAll.mutate()}
          >
            Approve all {drafts} drafts
          </ConfirmButton>
        </div>
      )}
      <FormError error={approveAll.error} />
      {groups.map((brief) => (
        <details key={brief}>
          <summary className="cursor-pointer font-semibold">{brief}</summary>
          <ul className="divide-y">
            {help.data
              .filter((h) => h.brief === brief)
              .map((item) => (
                <Row key={`${item.briefType}.${item.field}:${item.status}:${item.text ?? ""}`} item={item} isAdmin={isAdmin} />
              ))}
          </ul>
        </details>
      ))}
    </div>
  );
}
