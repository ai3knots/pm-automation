"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { CheckField, FormError, SubmitButton } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { api } from "@/lib/api";
import type { HandoffDto } from "@/lib/intake-types";
import { SCREEN_REASON_LABELS, screenText } from "@/lib/screen";
import { useUnsavedWarning } from "@/lib/unsaved";

function heldBack(promise: string) {
  const reasons = screenText(promise);
  return reasons.length > 0
    ? `Cannot be cleared: reads like ${reasons.map((r) => SCREEN_REASON_LABELS[r]).join(" and ")}.`
    : null;
}

function Choices({ handoff }: { handoff: HandoffDto }) {
  const queryClient = useQueryClient();
  const promises = [...new Set(handoff.details?.promises ?? [])];
  const [initial] = useState(() => promises.filter((p) => handoff.spokenPromises.includes(p)));
  const [chosen, setChosen] = useState(initial);
  const changed = chosen.length !== initial.length || chosen.some((p) => !initial.includes(p));
  useUnsavedWarning(changed);

  const save = useMutation({
    mutationFn: () =>
      api(`/projects/${handoff.projectId}/handoff/spoken-promises`, {
        method: "PATCH",
        body: { promises: chosen },
      }),
    meta: { success: "Promises decided" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });

  return (
    <form
      className="flex flex-col items-start gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <ul className="flex flex-col gap-3 text-sm">
        {promises.map((promise) => {
          const refusal = heldBack(promise);
          return (
            <li key={promise} className="flex flex-col gap-1 wrap-anywhere">
              <CheckField
                label={promise}
                disabled={refusal !== null}
                checked={chosen.includes(promise)}
                onChange={(checked) => {
                  save.reset();
                  setChosen((current) =>
                    checked ? [...current, promise] : current.filter((p) => p !== promise),
                  );
                }}
              />
              {refusal && <span className="pl-6.5 text-muted-foreground">{refusal}</span>}
            </li>
          );
        })}
      </ul>
      <FormError error={save.error} />
      <p className="text-sm text-muted-foreground">
        {handoff.promisesDecided
          ? "Every promise has been decided."
          : "Not decided yet. A welcome call cannot start until you save."}{" "}
        Saving decides all of them: the agent may repeat those ticked and will not mention the rest.
        Settle anything outside the plan with the client first.
      </p>
      <SubmitButton
        pending={save.isPending}
        disabled={!changed && handoff.promisesDecided}
        variant="outline"
      >
        Save decision ({chosen.length} cleared)
      </SubmitButton>
    </form>
  );
}

/** Which promises from the sale a voice agent may say back to the client. */
export function SpokenPromises({ handoff, canClear }: { handoff: HandoffDto; canClear: boolean }) {
  const promises = [...new Set(handoff.details?.promises ?? [])];
  return (
    <Section
      title="Promises a voice agent may repeat"
      description="Only those cleared here. Changing anything in the handoff clears them again."
    >
      {promises.length === 0 ? (
        <p className="text-sm text-muted-foreground">No promises are recorded.</p>
      ) : canClear ? (
        // Started afresh whenever the promises or what is cleared change.
        <Choices
          key={JSON.stringify([promises, handoff.spokenPromises, handoff.promisesDecided])}
          handoff={handoff}
        />
      ) : (
        <>
          <ul className="divide-y text-sm">
            {promises.map((promise) => (
              <li key={promise} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
                <span className="wrap-anywhere">{promise}</span>
                <span className="text-muted-foreground">
                  {handoff.spokenPromises.includes(promise) ? "Cleared" : "Not cleared"}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">The project’s PM or an admin clears them.</p>
        </>
      )}
    </Section>
  );
}
