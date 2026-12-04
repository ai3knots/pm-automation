"use client";

import { useQuery } from "@tanstack/react-query";

import { DueDate } from "@/components/due-date";
import { FormError } from "@/components/form-fields";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import type { MyWorkDto } from "@/lib/domain";

/** My work for someone limited to task work: the tasks they own. */
export function TaskWorkView({ initialWork }: { initialWork: MyWorkDto }) {
  const { data, error } = useQuery({
    queryKey: ["projects", "my-work"],
    queryFn: () => api<MyWorkDto>("/my-work"),
    initialData: initialWork,
  });

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title="My work" description={`Today is ${formatDate(data.today)}.`} />
      <FormError error={error} />
      <Section title="My tasks">
        {data.tasks.length === 0 ? (
          <p className="text-muted-foreground">You have no open tasks.</p>
        ) : (
          <ul className="divide-y">
            {data.tasks.map((task) => (
              <li key={task.id} className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0">
                <span className="wrap-anywhere">{task.title}</span>
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  <span className="wrap-anywhere">{task.bookTitle}</span>
                  <DueDate
                    date={task.dueDate}
                    overdue={task.overdue}
                    dueToday={task.dueDate === data.today}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
