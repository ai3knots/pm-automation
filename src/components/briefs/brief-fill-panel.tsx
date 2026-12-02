"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { toast } from "sonner";

import { FormError, SubmitButton } from "@/components/form-fields";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api } from "@/lib/api";
import type { BriefType } from "@/lib/intake";
import type { BriefFillDto } from "@/lib/intake-types";

/** A small table of book details: what is recorded beside what the brief says. */
function Compare({
  label,
  title,
  columns,
  rows,
}: {
  /** Names the region, for screen readers and links. */
  label: string;
  title: string;
  columns: [string, string];
  rows: { name: string; first: React.ReactNode; second: React.ReactNode }[];
}) {
  const id = useId();
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      <h3 id={id} className="font-heading font-semibold">
        {title}
      </h3>
      <Table aria-labelledby={id}>
        <TableHeader>
          <TableRow>
            <TableHead>Detail</TableHead>
            <TableHead>{columns[0]}</TableHead>
            <TableHead>{columns[1]}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.name}>
              <TableCell className="font-semibold whitespace-normal">{row.name}</TableCell>
              <TableCell className="wrap-anywhere whitespace-normal">{row.first}</TableCell>
              <TableCell className="wrap-anywhere whitespace-normal">{row.second}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

/** Shows what a brief would add to the book details, then fills the empty ones. */
export function BriefFillPanel({
  projectId,
  type,
  onDone,
}: {
  projectId: string;
  type: BriefType;
  /** Told which book details were filled. */
  onDone: (filled: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const path = `/projects/${projectId}/briefs/${type}/fill`;
  const preview = useQuery({
    queryKey: ["projects", projectId, "brief-fill", type],
    queryFn: () => api<BriefFillDto>(path),
    staleTime: 0,
  });
  const apply = useMutation({
    mutationFn: () => api<BriefFillDto>(path, { method: "POST", body: {} }),
    onSuccess: async ({ fill }) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      toast.success(
        `Filled ${fill.length} book detail${fill.length === 1 ? "" : "s"}, marked on the page`,
      );
      onDone(fill.map((item) => item.field));
    },
  });

  if (!preview.data) {
    return preview.error ? (
      <FormError error={preview.error} />
    ) : (
      <div role="status" aria-label="Checking the brief…" className="flex flex-col gap-2">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-24" />
      </div>
    );
  }
  const { fill, differs, byHand } = preview.data;

  return (
    <form
      className="flex flex-col gap-5 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        apply.mutate();
      }}
    >
      <p className="text-muted-foreground">
        Only empty book details are filled. Nothing already recorded is replaced.
      </p>
      {fill.length === 0 ? (
        <section aria-label="Will be filled" className="flex flex-col gap-1">
          <h3 className="font-heading font-semibold">Will be filled</h3>
          <p className="text-muted-foreground">Nothing: no empty detail has an answer here.</p>
        </section>
      ) : (
        <Compare
          label="Will be filled"
          title="Will be filled"
          columns={["Now", "After"]}
          rows={fill.map((item) => ({
            name: item.label,
            first: <span className="text-muted-foreground">Empty</span>,
            second: item.value,
          }))}
        />
      )}
      {differs.length > 0 && (
        <Compare
          label="Disagreements"
          title="Disagreements, left as they are"
          columns={["Recorded", "Brief says"]}
          rows={differs.map((item) => ({
            name: item.label,
            first: item.recorded,
            second: item.brief,
          }))}
        />
      )}
      {byHand.length > 0 && (
        <Compare
          label="Enter by hand"
          title="Enter by hand"
          columns={["Brief says", "Why"]}
          rows={byHand.map((item) => ({ name: item.label, first: item.brief, second: item.reason }))}
        />
      )}
      <FormError error={apply.error} />
      <SubmitButton
        pending={apply.isPending}
        pendingLabel="Filling…"
        disabled={fill.length === 0}
        className="self-start"
      >
        Fill {fill.length} empty field{fill.length === 1 ? "" : "s"}
      </SubmitButton>
    </form>
  );
}
