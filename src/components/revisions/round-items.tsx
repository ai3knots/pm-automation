"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { FormError, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { type RevisionRoundDto, type RevisionItemStatus } from "@/lib/domain";
import { cn } from "@/lib/utils";

type Item = RevisionRoundDto["items"][number];
type Change = { id: string; status: RevisionItemStatus };

function RequestedChange({
  item,
  busy,
  onChange,
}: {
  item: Item;
  busy: boolean;
  onChange: (change: Change) => void;
}) {
  const id = useId();
  const set = (status: RevisionItemStatus) => onChange({ id: item.id, status });
  const dropped = item.status === "cancelled";
  const button = (status: RevisionItemStatus, label: string) => (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`${label}: ${item.description}`}
      disabled={busy}
      onClick={() => set(status)}
    >
      {label}
    </Button>
  );
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
      <Checkbox
        id={id}
        className="size-5"
        aria-label={`Done: ${item.description}`}
        checked={item.status === "done"}
        disabled={busy || dropped}
        onCheckedChange={(checked) => set(checked === true ? "done" : "open")}
      />
      <Label
        htmlFor={id}
        className={cn(
          "-ml-3 min-w-0 grow basis-40 self-stretch pl-3 leading-snug font-normal wrap-anywhere",
          item.status !== "open" && "text-muted-foreground line-through",
        )}
      >
        {item.description}
      </Label>
      {dropped ? (
        <span className="flex items-center gap-1">
          <span className="text-xs text-muted-foreground">Dropped</span>
          {button("open", "Reopen")}
        </span>
      ) : (
        item.status === "open" && button("cancelled", "Drop")
      )}
    </li>
  );
}

/** The changes asked for in one round, to tick off as the team does them. */
export function RoundItems({ round }: { round: RevisionRoundDto }) {
  const queryClient = useQueryClient();
  const [description, setDescription] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["projects"] });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: Change) =>
      api(`/revision-items/${id}`, { method: "PATCH", body: { status } }),
    onSuccess: refresh,
  });
  const add = useMutation({
    mutationFn: () =>
      api(`/revision-rounds/${round.eventId}/items`, { method: "POST", body: { description } }),
    meta: { success: "Change added" },
    onSuccess: async () => {
      setDescription("");
      await refresh();
    },
  });
  // Shown as ticked at once, and put back if the server refuses.
  const items = round.items.map((item) =>
    setStatus.isPending && setStatus.variables.id === item.id
      ? { ...item, status: setStatus.variables.status }
      : item,
  );
  const wanted = items.filter((item) => item.status !== "cancelled");
  const done = wanted.filter((item) => item.status === "done").length;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground tabular-nums">
        {done} of {wanted.length} done
      </p>
      <ul className="divide-y" aria-label={`Changes in round ${round.round}`}>
        {items.map((item) => (
          <RequestedChange
            key={item.id}
            item={item}
            busy={setStatus.isPending}
            onChange={(change) => setStatus.mutate(change)}
          />
        ))}
      </ul>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate();
        }}
      >
        <div className="min-w-0 grow basis-52">
          <TextField
            label={`Add a change to round ${round.round} (staff only)`}
            maxLength={2000}
            value={description}
            onChange={setDescription}
          />
        </div>
        <Button type="submit" variant="outline" disabled={!description.trim() || add.isPending}>
          Add change
        </Button>
      </form>
      <FormError error={setStatus.error ?? add.error} />
    </div>
  );
}
