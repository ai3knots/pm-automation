"use client";

import { useQuery } from "@tanstack/react-query";

import { FormError } from "@/components/form-fields";
import { PageHeader } from "@/components/layout/page-header";
import { Segments } from "@/components/layout/segments";
import { api } from "@/lib/api";
import type { TaskDto } from "@/lib/domain";
import type { StaffRole } from "@/lib/roles";

import { TaskKanban } from "./lazy";

export function ClientWorkView({
  viewer,
  mine,
  initial,
}: {
  viewer: { id: string; role: StaffRole };
  mine: boolean;
  initial: { tasks: TaskDto[] };
}) {
  const queryKey = ["projects", "client-work", mine];
  const { data, error } = useQuery({
    queryKey,
    queryFn: () => api<{ tasks: TaskDto[] }>(`/board/client-work?mine=${mine}`),
    initialData: initial,
  });

  return (
    <div data-wide className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title="Client work"
        description="Everything the client hears about on live projects, by stage. Drag a card to move it on; whatever the rules need is asked for as you drop."
      />
      <Segments
        label="Whose client work"
        items={[
          { label: "All client work", href: "/client-work", selected: !mine },
          { label: "My client work", href: "/client-work?view=mine", selected: mine },
        ]}
      />
      <h2 className="sr-only">Board</h2>
      <FormError error={error} />
      <TaskKanban viewer={viewer} queryKey={queryKey} cards={data.tasks} showBook />
    </div>
  );
}
