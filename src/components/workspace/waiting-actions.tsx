"use client";

import { useState } from "react";

import { ProposalCard } from "@/components/agent/proposal-card";
import { FormError, SubmitButton, TextAreaField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { PLAN_LIMITS, type QuestionDto } from "@/lib/client-agent";
import { formatDateTime } from "@/lib/dates";
import type { WorkspaceDto } from "@/lib/workspace";

import { useAgentAction, useWorkspace, useWorkspaceChange } from "./use-workspace";

/** Something the agent asks: pick an answer, write one, or say it is not needed. */
export function AgentQuestion({
  clientId,
  question,
  bookTitle,
  canManage,
}: {
  clientId: string;
  question: QuestionDto;
  bookTitle?: string;
  canManage: boolean;
}) {
  const change = useWorkspaceChange(clientId);
  const [writing, setWriting] = useState(question.options.length === 0);
  const [written, setWritten] = useState("");
  const answer = (text: string | null) =>
    change.mutate({ action: "answer", questionId: question.id, answer: text });
  const sending = (text: string | null) => change.isPending && change.variables.answer === text;
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border bg-card p-3 text-sm">
      <p className="font-semibold wrap-anywhere">{question.question}</p>
      {(bookTitle || question.why) && (
        <p className="text-muted-foreground wrap-anywhere">
          {[bookTitle && `${bookTitle}.`, question.why].filter(Boolean).join(" ")}
        </p>
      )}
      {canManage && (
        <>
          {writing && (
            <TextAreaField
              label="Your answer"
              value={written}
              maxLength={PLAN_LIMITS.answer}
              disabled={change.isPending}
              onChange={setWritten}
            />
          )}
          <div className="flex flex-wrap gap-2">
            {writing ? (
              <SubmitButton
                type="button"
                size="sm"
                disabled={change.isPending || !written.trim()}
                pending={sending(written.trim())}
                onClick={() => answer(written.trim())}
              >
                Send
              </SubmitButton>
            ) : (
              <>
                {question.options.map((option) => (
                  <Button
                    key={option}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-auto max-w-full whitespace-normal"
                    disabled={change.isPending}
                    onClick={() => answer(option)}
                  >
                    {sending(option) && <Spinner data-icon="inline-start" aria-hidden="true" />}
                    {option}
                  </Button>
                ))}
                <Button type="button" size="sm" variant="ghost" disabled={change.isPending} onClick={() => setWriting(true)}>
                  Something else
                </Button>
              </>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`Not needed: ${question.question}`}
              disabled={change.isPending}
              onClick={() => answer(null)}
            >
              Not needed
            </Button>
          </div>
          <FormError error={change.error} />
        </>
      )}
    </div>
  );
}

/** A call that waits for a person's yes. */
export function HeldCall({
  clientId,
  call,
  timeZone,
}: {
  clientId: string;
  call: WorkspaceDto["heldCalls"][number];
  timeZone: string;
}) {
  const act = useAgentAction(clientId);
  const send = (action: "release" | "cancel") =>
    act.mutate({ path: `/ai-autopilot/calls/${call.id}`, body: { action } });
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border bg-card p-3 text-sm">
      <p className="font-semibold">
        {call.what}, {call.bookTitle}
      </p>
      <p className="text-muted-foreground wrap-anywhere">
        {call.reason} No earlier than {formatDateTime(call.earliestAt, timeZone)}.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={act.isPending} onClick={() => send("release")}>
          {act.isPending && <Spinner data-icon="inline-start" aria-hidden="true" />}
          Confirm the call
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={act.isPending} onClick={() => send("cancel")}>
          Don&apos;t call
        </Button>
      </div>
      <FormError error={act.error} />
    </div>
  );
}

/** Under a chat answer: the confirm step for what it prepared, or that it is settled. */
export function PreparedAction({
  clientId,
  proposalId,
  callId,
  timeZone,
}: {
  clientId: string;
  proposalId?: string;
  callId?: string;
  timeZone: string;
}) {
  const { data } = useWorkspace(clientId);
  if (!data) return <Spinner />;
  const proposal = data.proposals.find((p) => p.id === proposalId);
  if (proposal) return <ProposalCard proposal={proposal} timeZone={timeZone} />;
  const call = data.heldCalls.find((c) => c.id === callId);
  if (call) return <HeldCall clientId={clientId} call={call} timeZone={timeZone} />;
  return <p className="text-xs text-muted-foreground">Already decided.</p>;
}
