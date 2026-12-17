"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";

import {
  CheckField,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { SaveBar } from "@/components/layout/save-bar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { optionsFrom } from "@/lib/brief-fields";
import { useDraft } from "@/lib/draft";
import type { HandoffFieldKey } from "@/lib/handoff";
import { MANUSCRIPT_STATUSES, MANUSCRIPT_STATUS_LABELS } from "@/lib/intake";
import type { HandoffDto } from "@/lib/intake-types";
import { useUnsavedWarning } from "@/lib/unsaved";

/** Where a checklist field sits in this form, for jumping to it. */
export const salesId = (key: HandoffFieldKey) => `sales-${key}`;

/** An ISO time as the date-and-time input wants it, in the browser's own time. */
function toLocalInput(iso: string | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function toValues(details: HandoffDto["details"]) {
  return {
    manuscriptStatus: details?.manuscriptStatus ?? "",
    manuscriptWordCount: String(details?.manuscriptWordCount ?? ""),
    manuscriptNotes: details?.manuscriptNotes ?? "",
    clientExpectations: details?.clientExpectations ?? "",
    promises: details?.promises?.join("\n") ?? "",
    noPromises: details?.promises?.length === 0,
    futureRequirements: details?.futureRequirements?.join("\n") ?? "",
    noFutureRequirements: details?.futureRequirements?.length === 0,
    welcomeCallAt: toLocalInput(details?.welcomeCallAt),
  };
}

type Values = Record<keyof ReturnType<typeof toValues>, string | boolean>;

/** The form as the API expects it. For the lists, empty means "none" and null "not asked". */
function toBody(values: Values) {
  const text = (key: keyof Values) => (values[key] as string).trim() || null;
  const list = (key: "promises" | "futureRequirements", none: boolean) => {
    if (none) return [];
    const items = (values[key] as string)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    return items.length > 0 ? items : null;
  };
  return {
    manuscriptStatus: text("manuscriptStatus"),
    manuscriptWordCount: text("manuscriptWordCount") && Number(values.manuscriptWordCount),
    manuscriptNotes: text("manuscriptNotes"),
    clientExpectations: text("clientExpectations"),
    promises: list("promises", values.noPromises as boolean),
    futureRequirements: list("futureRequirements", values.noFutureRequirements as boolean),
    welcomeCallAt: values.welcomeCallAt
      ? new Date(values.welcomeCallAt as string).toISOString()
      : null,
  };
}

export function HandoffForm({
  handoff,
  onDirtyChange,
}: {
  handoff: HandoffDto;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const draft = useDraft<Values>(toValues(handoff.details));
  useUnsavedWarning(draft.dirty);
  useEffect(() => {
    onDirtyChange?.(draft.dirty);
  }, [draft.dirty, onDirtyChange]);

  const save = useMutation({
    mutationFn: (values: Values) => {
      const before = toBody(draft.saved);
      const changed = Object.entries(toBody(values)).filter(
        ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof typeof before]),
      );
      return api(`/projects/${handoff.projectId}/handoff`, {
        method: "PATCH",
        body: Object.fromEntries(changed),
      });
    },
    onSuccess: async (_data, sent) => {
      draft.accept(sent);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  function set(key: keyof Values, value: string | boolean) {
    save.reset();
    draft.set(key, value);
  }
  const text = (key: keyof Values) => ({
    value: draft.values[key] as string,
    onChange: (value: string) => set(key, value),
  });
  const confirmed = handoff.status === "confirmed";

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(draft.values);
      }}
    >
      {confirmed && (
        <Alert className="border-theirs/30 bg-theirs-surface text-theirs">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>This handoff is confirmed</AlertTitle>
          <AlertDescription>
            Saving any change here will un-confirm the handoff, and it will need to be confirmed
            again before calls can proceed.
          </AlertDescription>
        </Alert>
      )}
      <div className="flex max-w-2xl flex-col gap-5">
        <div id={salesId("manuscriptStatus")} className="flex scroll-mt-6 flex-col gap-5">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <SelectField
              label="Manuscript status"
              noneLabel="Not confirmed"
              options={optionsFrom(MANUSCRIPT_STATUSES, MANUSCRIPT_STATUS_LABELS)}
              {...text("manuscriptStatus")}
            />
            <TextField label="Word count" type="number" min={0} {...text("manuscriptWordCount")} />
          </div>
          <TextAreaField label="Manuscript notes" {...text("manuscriptNotes")} />
        </div>
        <div id={salesId("clientExpectations")} className="scroll-mt-6">
          <TextAreaField label="Client expectations" {...text("clientExpectations")} />
        </div>
        <div id={salesId("promisesMade")} className="flex scroll-mt-6 flex-col gap-2">
          <TextAreaField
            label="Promises made during the sale (one per line)"
            disabled={draft.values.noPromises as boolean}
            {...text("promises")}
          />
          <CheckField
            label="No promises were made"
            checked={draft.values.noPromises as boolean}
            onChange={(checked) => set("noPromises", checked)}
          />
        </div>
        <div id={salesId("futureRequirements")} className="flex scroll-mt-6 flex-col gap-2">
          <TextAreaField
            label="Potential future requirements (one per line)"
            disabled={draft.values.noFutureRequirements as boolean}
            {...text("futureRequirements")}
          />
          <CheckField
            label="No future requirements identified"
            checked={draft.values.noFutureRequirements as boolean}
            onChange={(checked) => set("noFutureRequirements", checked)}
          />
        </div>
        <div id={salesId("welcomeCallTime")} className="scroll-mt-6">
          <TextField
            label="Welcome call time (your local time)"
            type="datetime-local"
            {...text("welcomeCallAt")}
          />
        </div>
        <p className="text-sm text-muted-foreground">
          Changes here, including earlier wording, are kept on the timeline for good.
        </p>
      </div>
      <SaveBar
        label="Save handoff"
        dirty={draft.dirty}
        pending={save.isPending}
        error={save.error}
        saved={save.isSuccess ? "Handoff saved" : null}
      />
    </form>
  );
}
