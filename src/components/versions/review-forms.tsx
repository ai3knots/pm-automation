"use client";

import { useId, useState } from "react";

import { useMarkDirty } from "@/components/form-dialog";
import { FormError, SubmitButton, TextAreaField, TextField, ToggleField } from "@/components/form-fields";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldGroup, FieldLegend, FieldSet } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { COVER_CHECKS, type CoverChecks, type StaffDeliverableDto, type VersionDto } from "@/lib/domain";
import { cn } from "@/lib/utils";

import { FileLink } from "./file-link";
import { useReview } from "./use-review";

type FormProps = { deliverable: StaffDeliverableDto; onDone: () => void };

/** What is being judged, kept in view while judging it. */
function UnderReview({ version }: { version?: VersionDto }) {
  if (!version) return null;
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border bg-background p-3">
      <span className="text-sm font-semibold">What you are reviewing</span>
      <p className="text-sm wrap-anywhere whitespace-pre-wrap">
        {version.note ?? <span className="text-muted-foreground">No note on this version.</span>}
      </p>
      {version.fileUrl ? (
        <FileLink url={version.fileUrl} />
      ) : (
        <p className="text-sm text-muted-foreground">No file link on this version.</p>
      )}
    </div>
  );
}

function CoverCheckList({
  checks,
  onChange,
}: {
  checks: CoverChecks;
  onChange: (checks: CoverChecks) => void;
}) {
  const id = useId();
  const markDirty = useMarkDirty();
  const passed = COVER_CHECKS.filter((c) => checks[c.key]).length;
  return (
    <FieldSet className="gap-2">
      <FieldLegend variant="label">Cover checks</FieldLegend>
      <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
        {passed} of {COVER_CHECKS.length} passed
      </p>
      <div className="flex flex-col gap-2">
        {COVER_CHECKS.map((check) => (
          <Label
            key={check.key}
            htmlFor={`${id}-${check.key}`}
            className={cn(
              "flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-3 leading-snug font-normal",
              checks[check.key] ? "border-done/40 bg-done-surface" : "bg-card hover:bg-muted/60",
            )}
          >
            <Checkbox
              id={`${id}-${check.key}`}
              className="size-5"
              checked={checks[check.key]}
              onCheckedChange={(value) => {
                markDirty();
                onChange({ ...checks, [check.key]: value === true });
              }}
            />
            {check.label}
          </Label>
        ))}
      </div>
    </FieldSet>
  );
}

/** The internal review: approve the version or send it back, in one place. */
export function ReviewForm({
  deliverable,
  version,
  start,
  only,
  onDone,
}: FormProps & {
  version?: VersionDto;
  start: "approve" | "return";
  /** Leave out the choice of decision, where one has already been made. */
  only?: boolean;
}) {
  const isCover = deliverable.type === "cover";
  const [decision, setDecision] = useState<string>(start);
  // Nothing is ticked in advance: each check is a deliberate answer.
  const [checks, setChecks] = useState(
    () => Object.fromEntries(COVER_CHECKS.map((c) => [c.key, false])) as CoverChecks,
  );
  const [overrideReason, setOverrideReason] = useState("");
  const [comment, setComment] = useState("");
  const [fix, setFix] = useState("");
  const save = useReview(deliverable, onDone);
  const approving = decision === "approve";
  const unticked = COVER_CHECKS.filter((c) => !checks[c.key]).length;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(
          approving
            ? { action: "approve", comment, ...(isCover ? { checks, overrideReason } : {}) }
            : { action: "return", comment: fix },
        );
      }}
    >
      <FieldGroup>
        <SensitiveWarning />
        <UnderReview version={version} />
        {!only && (
          <ToggleField
            label="Your decision"
            options={[
              { value: "approve", label: "Approve" },
              { value: "return", label: "Return for changes" },
            ]}
            value={decision}
            onChange={(value) => {
              save.reset();
              setDecision(value);
            }}
          />
        )}
        {approving ? (
          <>
            {isCover && (
              <>
                <CoverCheckList
                  checks={checks}
                  onChange={(next) => {
                    save.reset();
                    setChecks(next);
                  }}
                />
                {unticked > 0 && (
                  <TextAreaField
                    label={`Reason for approving with ${unticked} not passed (otherwise return it)`}
                    maxLength={1000}
                    value={overrideReason}
                    onChange={setOverrideReason}
                  />
                )}
              </>
            )}
            <TextAreaField
              label="Review comment (optional, staff only)"
              maxLength={2000}
              value={comment}
              onChange={setComment}
            />
          </>
        ) : (
          <TextAreaField
            label="What needs fixing (staff only)"
            required
            maxLength={2000}
            value={fix}
            onChange={setFix}
          />
        )}
        <p className="text-sm text-muted-foreground">
          {approving
            ? "Decisions are kept for good."
            : "The fix goes into a new version. Decisions are kept for good."}
        </p>
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>
          {approving ? "Approve" : "Return to the team"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

/** Takes back an internal approval before anything has been sent. */
export function WithdrawApprovalForm({ deliverable, onDone }: FormProps) {
  const [comment, setComment] = useState("");
  const save = useReview(deliverable, onDone);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ action: "return", comment });
      }}
    >
      <FieldGroup>
        <SensitiveWarning />
        <p className="text-sm text-muted-foreground">
          It goes back to the team, and the fix goes into a new version. Decisions are kept for good.
        </p>
        <TextAreaField
          label="Why the approval is being withdrawn (staff only)"
          required
          maxLength={2000}
          value={comment}
          onChange={setComment}
        />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Withdraw approval</SubmitButton>
      </FieldGroup>
    </form>
  );
}

export function SendForm({ deliverable, onDone }: FormProps) {
  const [dueDate, setDueDate] = useState("");
  const [clientNextStep, setClientNextStep] = useState("");
  const save = useReview(deliverable, onDone);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ action: "send", dueDate: dueDate || null, clientNextStep });
      }}
    >
      <FieldGroup>
        <SensitiveWarning />
        <p className="text-sm text-muted-foreground">
          Record this once you have sent it. The CRM does not send anything itself.
        </p>
        <TextField
          label="Client’s response due (blank if not agreed)"
          type="date"
          value={dueDate}
          onChange={setDueDate}
        />
        <TextField
          label="Client next step (may be told to the client)"
          value={clientNextStep}
          onChange={setClientNextStep}
        />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending}>Mark as sent</SubmitButton>
      </FieldGroup>
    </form>
  );
}
