"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormError, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { type RevisionRoundDto, type TaskStatus } from "@/lib/domain";
import { cn } from "@/lib/utils";

/** The changes asked for in one round, to tick off as the team does them. */
export function RoundItems({ round }: { round: RevisionRoundDto }) {
  const queryClient = useQueryClient();
  const [description, setDescription] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["projects"] });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: TaskStatus }) =>
      api(`/revision-items/${id}`, { method: "PATCH", body: { status } }),
    onSuccess: refresh,
  });
  const add = useMutation({
    mutationFn: () =>
      api(`/revision-rounds/${round.eventId}/items`, { method: "POST", body: { description } }),
    onSuccess: async () => {
      setDescription("");
      await refresh();
    },
  });

  return (
    <div className="grid gap-2">
      <ul className="grid gap-1" aria-label={`Changes in round ${round.round}`}>
        {round.items.map((item) => {
          const button = (status: TaskStatus, label: string) => (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${label}: ${item.description}`}
              disabled={setStatus.isPending}
              onClick={() => setStatus.mutate({ id: item.id, status })}
            >
              {label}
            </Button>
          );
          return (
            <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span
                className={cn(item.status !== "open" && "text-muted-foreground line-through")}
              >
                {item.description}
              </span>
              <span className="ml-auto flex items-center gap-1">
                {item.status === "open" ? (
                  <>
                    {button("done", "Done")}
                    {button("cancelled", "Drop")}
                  </>
                ) : (
                  <>
                    <span className="text-xs text-muted-foreground">
                      {item.status === "done" ? "Done" : "Dropped"}
                    </span>
                    {button("open", "Reopen")}
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate();
        }}
      >
        <div className="grow">
          <TextField
            label={`Add a change to round ${round.round} (staff only)`}
            maxLength={2000}
            value={description}
            onChange={setDescription}
          />
        </div>
        <Button type="submit" variant="outline" disabled={!description.trim() || add.isPending}>
          Add
        </Button>
      </form>
      <FormError error={setStatus.error ?? add.error} />
    </div>
  );
}
