"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { FormError } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { BriefType } from "@/lib/intake";
import type { BriefFillDto } from "@/lib/intake-types";

/** Shows what a brief would add to the book details, then fills the empty ones. */
export function BriefFillPanel({
  projectId,
  type,
  onDone,
}: {
  projectId: string;
  type: BriefType;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const path = `/projects/${projectId}/briefs/${type}/fill`;
  const preview = useQuery({
    queryKey: ["projects", projectId, "brief-fill", type],
    queryFn: () => api<BriefFillDto>(path),
    staleTime: 0,
  });
  const apply = useMutation({
    mutationFn: () => api(path, { method: "POST", body: {} }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onDone();
    },
  });

  if (!preview.data) return preview.error ? <FormError error={preview.error} /> : <p>Checking…</p>;
  const { fill, differs, byHand } = preview.data;

  return (
    <div className="grid gap-4 text-sm">
      <section aria-label="Will be filled" className="grid gap-1">
        <h3 className="font-medium">Will be filled</h3>
        {fill.length === 0 ? (
          <p className="text-muted-foreground">Nothing: no empty detail has an answer here.</p>
        ) : (
          <ul className="list-disc pl-5">
            {fill.map((item) => (
              <li key={item.field}>
                <span className="text-muted-foreground">{item.label}:</span> {item.value}
              </li>
            ))}
          </ul>
        )}
      </section>
      {differs.length > 0 && (
        <section aria-label="Disagreements" className="grid gap-1">
          <h3 className="font-medium">Disagreements, left as they are</h3>
          <ul className="list-disc pl-5">
            {differs.map((item) => (
              <li key={item.label}>
                <span className="text-muted-foreground">{item.label}:</span> recorded “
                {item.recorded}”, brief says “{item.brief}”
              </li>
            ))}
          </ul>
        </section>
      )}
      {byHand.length > 0 && (
        <section aria-label="Enter by hand" className="grid gap-1">
          <h3 className="font-medium">Enter by hand</h3>
          <ul className="list-disc pl-5">
            {byHand.map((item) => (
              <li key={item.label}>
                <span className="text-muted-foreground">{item.label}:</span> “{item.brief}” (
                {item.reason})
              </li>
            ))}
          </ul>
        </section>
      )}
      <FormError error={apply.error} />
      <Button
        className="justify-self-start"
        disabled={fill.length === 0 || apply.isPending}
        onClick={() => apply.mutate()}
      >
        {apply.isPending ? "Filling…" : `Fill ${fill.length} empty field${fill.length === 1 ? "" : "s"}`}
      </Button>
    </div>
  );
}
