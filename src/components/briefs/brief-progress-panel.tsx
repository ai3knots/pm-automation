"use client";

import { ProgressRing } from "@/components/layout/progress-ring";
import { Section } from "@/components/layout/section";
import { BriefStatusBadge, ToneBadge } from "@/components/status";
import { BRIEF_FIELDS } from "@/lib/brief-fields";
import { answeredCount, missingAnswers, nextBriefStep } from "@/lib/brief-progress";
import { answerId } from "@/lib/brief-values";
import { formatDate } from "@/lib/dates";
import type { BriefType } from "@/lib/intake";
import type { BriefDto } from "@/lib/intake-types";

import { BriefStatusButton, BriefStepButton } from "./brief-actions";

/** Brings a question into view and puts the cursor in it. */
function jumpTo(key: string) {
  const question = document.getElementById(answerId(key));
  question?.scrollIntoView({ block: "center" });
  question?.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
}

export function BriefProgress({
  projectId,
  type,
  brief,
  typed,
  dirty,
}: {
  projectId: string;
  type: BriefType;
  brief?: BriefDto;
  /** The answers as typed, saved or not. */
  typed: Record<string, unknown>;
  dirty: boolean;
}) {
  const total = BRIEF_FIELDS[type].length;
  const answered = answeredCount(type, typed);
  const missing = missingAnswers(type, typed);
  const step = nextBriefStep(type, brief);

  return (
    <Section title="Progress">
      <div className="flex items-center gap-4">
        <ProgressRing done={answered} total={total} />
        <div className="flex flex-col items-start gap-1.5 text-sm">
          <span className="tabular-nums">
            {answered} of {total} answered
          </span>
          {brief ? (
            <BriefStatusBadge status={brief.status} />
          ) : (
            <ToneBadge tone="idle">Not tracked</ToneBadge>
          )}
          {brief?.sentOn && (
            <span className="text-muted-foreground">Sent {formatDate(brief.sentOn)}</span>
          )}
        </div>
      </div>
      {missing.length === 0 ? (
        <p className="text-sm text-done">Everything needed to accept it is answered.</p>
      ) : (
        <div className="flex flex-col gap-1.5 text-sm">
          <h3 className="font-semibold">Needed before accepting ({missing.length})</h3>
          <ul className="flex max-h-56 flex-col items-start gap-1 overflow-y-auto">
            {missing.map((field) => (
              <li key={field.key}>
                <button
                  type="button"
                  className="text-left text-primary underline underline-offset-4"
                  onClick={() => jumpTo(field.key)}
                >
                  {field.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {dirty ? (
        <p className="text-sm text-muted-foreground">Save the answers before changing the status.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {step?.kind === "status" && (
            <BriefStepButton projectId={projectId} type={type} brief={brief} step={step} />
          )}
          <BriefStatusButton
            projectId={projectId}
            type={type}
            brief={brief}
            trigger="Change status"
            variant="outline"
            size="sm"
          />
        </div>
      )}
    </Section>
  );
}
