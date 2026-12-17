"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ConfirmButton } from "@/components/form-dialog";
import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  ToggleField,
} from "@/components/form-fields";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { StaffDto } from "@/lib/domain";
import { changedFields } from "@/lib/forms";
import {
  CHECKPOINT_LABELS,
  CHECKPOINTS,
  type ConcernDto,
  CONCERN_SEVERITIES,
  HEALTH_LABELS,
  HEALTH_MEANINGS,
  HEALTH_RATINGS,
  SEVERITY_LABELS,
} from "@/lib/health";
import { managesAccounts } from "@/lib/roles";

type Request = { path: string; method: "POST" | "PATCH"; body: unknown };

/** Saves to a health address, then refreshes everything about projects. */
function useSave(success: string, onSaved: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ path, ...options }: Request) => api(path, options),
    meta: { success },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved();
    },
  });
}

function useValues<T extends Record<string, string>>(start: T, reset: () => void) {
  const [initial] = useState(start);
  const [values, setValues] = useState(initial);
  const field = (name: keyof T & string) => ({
    value: values[name],
    onChange: (value: string) => {
      reset();
      setValues((current) => ({ ...current, [name]: value }));
    },
  });
  return { initial, values, field };
}

/** Raise a concern, or edit an open one. */
export function ConcernForm({
  projectId,
  concern,
  onSaved,
}: {
  projectId: string;
  concern?: ConcernDto;
  onSaved: () => void;
}) {
  const staff = useQuery({ queryKey: ["staff"], queryFn: () => api<StaffDto[]>("/staff") });
  const save = useSave(concern ? "Concern saved" : "Concern raised", onSaved);
  const [severityError, setSeverityError] = useState<string | undefined>();
  const { initial, values, field } = useValues(
    {
      summary: concern?.summary ?? "",
      severity: concern?.severity ?? "",
      ownerId: concern?.ownerId ?? "",
    },
    save.reset,
  );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!values.severity) {
          setSeverityError("Choose how serious the concern is.");
          return;
        }
        if (concern) {
          const { ownerId, ...rest } = changedFields(values, initial);
          save.mutate({
            path: `/concerns/${concern.id}`,
            method: "PATCH",
            body: { ...rest, ownerId: ownerId === undefined ? undefined : ownerId || null },
          });
        } else {
          save.mutate({
            path: `/projects/${projectId}/concerns`,
            method: "POST",
            body: { ...values, ownerId: values.ownerId || undefined },
          });
        }
      }}
    >
      <FieldGroup className="gap-4">
        <TextAreaField label="What is the concern?" required maxLength={2000} {...field("summary")} />
        <ToggleField
          label="How serious is it?"
          error={severityError}
          options={CONCERN_SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABELS[s] }))}
          value={values.severity}
          onChange={(value) => {
            setSeverityError(undefined);
            field("severity").onChange(value);
          }}
        />
        <p className="text-sm text-muted-foreground">
          A major concern turns the book Red and puts offering extra services to this client on hold.
          A minor one turns it Yellow.
        </p>
        {staff.data ? (
          <SelectField
            label="Who deals with it"
            noneLabel={concern ? "Nobody" : "The project’s PM"}
            options={staff.data
              // A concern is only seen by account management and admins.
              .filter((s) => (s.isActive && managesAccounts(s.role)) || s.id === concern?.ownerId)
              .map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }))}
            {...field("ownerId")}
          />
        ) : (
          !staff.error && <Skeleton className="h-14" />
        )}
        <FormError error={save.error ?? staff.error} />
        <SubmitButton pending={save.isPending} className="self-start">
          {concern ? "Save changes" : "Raise concern"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

export function ResolveForm({ concern, onSaved }: { concern: ConcernDto; onSaved: () => void }) {
  const save = useSave("Concern resolved", onSaved);
  const { values, field } = useValues({ resolution: "" }, save.reset);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({
          path: `/concerns/${concern.id}`,
          method: "PATCH",
          body: { status: "resolved", resolution: values.resolution },
        });
      }}
    >
      <FieldGroup className="gap-4">
        <p className="text-sm wrap-anywhere">{concern.summary}</p>
        <TextAreaField label="How was it resolved?" required maxLength={2000} {...field("resolution")} />
        <FormError error={save.error} />
        <SubmitButton pending={save.isPending} className="self-start">
          Mark resolved
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

export function ReopenButton({ concern }: { concern: ConcernDto }) {
  const save = useSave("Concern reopened", () => {});
  return (
    <>
      <ConfirmButton
        variant="ghost"
        size="sm"
        disabled={save.isPending}
        aria-label={`Reopen: ${concern.summary}`}
        title="Reopen this concern?"
        description={
          concern.severity === "major"
            ? "Reopening a major concern turns the book Red and puts offering extra services to this client on hold."
            : "This concern will be marked open again."
        }
        confirm="Reopen"
        confirmVariant="default"
        onConfirm={() =>
          save.mutate({ path: `/concerns/${concern.id}`, method: "PATCH", body: { status: "open" } })
        }
      >
        {save.isPending ? "Reopening…" : "Reopen"}
      </ConfirmButton>
      <FormError error={save.error} />
    </>
  );
}

/** Record how the relationship stands, at a checkpoint or any other time. */
export function RatingForm({ projectId, onSaved }: { projectId: string; onSaved: () => void }) {
  const save = useSave("Health recorded", onSaved);
  const [ratingError, setRatingError] = useState<string | undefined>();
  const { values, field } = useValues({ rating: "", reason: "", checkpoint: "" }, save.reset);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!values.rating) {
          setRatingError("Choose a health rating.");
          return;
        }
        save.mutate({
          path: `/projects/${projectId}/health`,
          method: "POST",
          body: { ...values, checkpoint: values.checkpoint || null },
        });
      }}
    >
      <FieldGroup className="gap-4">
        <ToggleField
          label="Rating"
          error={ratingError}
          options={HEALTH_RATINGS.map((r) => ({ value: r, label: HEALTH_LABELS[r] }))}
          value={values.rating}
          onChange={(value) => {
            setRatingError(undefined);
            field("rating").onChange(value);
          }}
        />
        <ul className="text-sm text-muted-foreground">
          {HEALTH_RATINGS.map((r) => (
            <li key={r}>
              {HEALTH_LABELS[r]}: {HEALTH_MEANINGS[r].toLowerCase()}
            </li>
          ))}
        </ul>
        <TextAreaField label="What is it based on?" required maxLength={2000} {...field("reason")} />
        <SelectField
          label="Checkpoint"
          noneLabel="Not at a checkpoint"
          options={CHECKPOINTS.map((c) => ({ value: c, label: CHECKPOINT_LABELS[c] }))}
          {...field("checkpoint")}
        />
        <FormError error={save.error} />
        <p className="text-sm text-muted-foreground">
          Ratings are kept as history. Open concerns can hold a book below the rating you give.
        </p>
        <SubmitButton pending={save.isPending} className="self-start">
          Record rating
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
