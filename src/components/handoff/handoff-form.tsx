"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useEffect } from "react";

import { SaveBar } from "@/components/layout/save-bar";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { useDraft } from "@/lib/draft";
import type { HandoffFieldKey } from "@/lib/handoff";
import type { HandoffDto } from "@/lib/intake-types";
import { useUnsavedWarning } from "@/lib/unsaved";

import { HandoffFields, type HandoffValues, toBody, toValues } from "./handoff-fields";

/** Where a checklist field sits in this form, for jumping to it. */
export const salesId = (key: HandoffFieldKey | string) => `sales-${key}`;

export function HandoffForm({
  handoff,
  planLines,
  onDirtyChange,
}: {
  handoff: HandoffDto;
  planLines: string[];
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const draft = useDraft<HandoffValues>(toValues(handoff.details, handoff.forms, planLines));
  useUnsavedWarning(draft.dirty);
  useEffect(() => {
    onDirtyChange?.(draft.dirty);
  }, [draft.dirty, onDirtyChange]);

  const save = useMutation({
    mutationFn: (values: HandoffValues) => {
      const before = toBody(draft.saved) as Record<string, unknown>;
      const changed = Object.entries(toBody(values)).filter(
        ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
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
          <AlertTitle>This handoff is accepted</AlertTitle>
          <AlertDescription>
            Saving any change here reopens it, and the PM will need to accept it again.
          </AlertDescription>
        </Alert>
      )}
      <HandoffFields
        values={draft.values}
        set={(key, value) => {
          save.reset();
          draft.set(key, value);
        }}
        planLines={planLines}
        sectionId={salesId}
      />
      <p className="text-sm text-muted-foreground">
        Changes here, including earlier wording, are kept on the timeline for good.
      </p>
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
