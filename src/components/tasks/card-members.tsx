"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { CheckboxGroup, FormError, SubmitButton } from "@/components/form-fields";
import { FieldGroup } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { PersonRef, TaskDto } from "@/lib/domain";

/** Who else is on a card. Offers only the people this person may add or remove. */
export function CardMembersForm({
  task,
  choices,
  onSaved,
}: {
  task: TaskDto;
  choices: PersonRef[];
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [before] = useState(() =>
    task.members.map((m) => m.id).filter((id) => choices.some((c) => c.id === id)),
  );
  const [chosen, setChosen] = useState(before);
  const add = chosen.filter((id) => !before.includes(id));
  const remove = before.filter((id) => !chosen.includes(id));

  const save = useMutation({
    mutationFn: () =>
      api(`/tasks/${task.id}`, {
        method: "PATCH",
        body: { addMemberIds: add, removeMemberIds: remove },
      }),
    meta: { success: "Members saved" },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["board", "workload"] }),
      ]);
      onSaved();
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <CheckboxGroup
          label="Task members"
          hint="Anyone added who is not yet on the project joins it."
          options={choices.map((person) => ({ value: person.id, label: person.name }))}
          value={chosen}
          onChange={(ids) => {
            save.reset();
            setChosen(ids);
          }}
        />
        <FormError error={save.error} />
        <SubmitButton
          pending={save.isPending}
          disabled={add.length === 0 && remove.length === 0}
          className="self-start"
        >
          Save members
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
