"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CheckSquare, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Section } from "@/components/layout/section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { CardPageWithMetaDto } from "@/server/card-views";
import type { ChecklistItemDto } from "@/server/checklists";

export function TaskChecklists({
  taskId,
  projectId,
  items,
  canEdit,
  archived,
}: {
  taskId: string;
  projectId: string;
  items: ChecklistItemDto[];
  canEdit: boolean;
  archived: boolean;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const cardQueryKey = ["projects", projectId, "cards", taskId] as const;

  useEffect(() => {
    if (editingId && window.matchMedia("(pointer: fine)").matches) {
      editInputRef.current?.focus();
    }
  }, [editingId]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: cardQueryKey });
    queryClient.invalidateQueries({ queryKey: ["projects"] });
  };

  const add = useMutation({
    mutationFn: (title: string) =>
      api<ChecklistItemDto>(`/tasks/${taskId}/checklists`, {
        method: "POST",
        body: { title },
      }),
    onMutate: async (title) => {
      await queryClient.cancelQueries({ queryKey: cardQueryKey });
      const previous = queryClient.getQueryData<CardPageWithMetaDto>(cardQueryKey);
      if (previous) {
        const optimistic: ChecklistItemDto = {
          id: `temp-${Date.now()}`,
          taskId,
          title,
          completed: false,
          completedAt: null,
          completedById: null,
          createdById: null,
          position: "",
          createdAt: new Date().toISOString(),
        };
        queryClient.setQueryData<CardPageWithMetaDto>(cardQueryKey, {
          ...previous,
          checklists: [...previous.checklists, optimistic],
        });
      }
      return { previous };
    },
    onError: (err: Error, _title, context) => {
      if (context?.previous) {
        queryClient.setQueryData(cardQueryKey, context.previous);
      }
      toast.error(err.message);
    },
    onSettled: invalidate,
  });

  const update = useMutation({
    mutationFn: ({
      itemId,
      body,
    }: {
      itemId: string;
      body: { completed?: boolean; title?: string; beforeId?: string; afterId?: string };
    }) =>
      api<ChecklistItemDto>(`/tasks/${taskId}/checklists/${itemId}`, {
        method: "PATCH",
        body,
      }),
    onMutate: async ({ itemId, body }) => {
      await queryClient.cancelQueries({ queryKey: cardQueryKey });
      const previous = queryClient.getQueryData<CardPageWithMetaDto>(cardQueryKey);
      if (previous) {
        let nextList = previous.checklists.map((item) =>
          item.id === itemId
            ? {
                ...item,
                ...(body.completed !== undefined ? { completed: body.completed } : {}),
                ...(body.title !== undefined ? { title: body.title } : {}),
              }
            : item,
        );
        if (body.beforeId !== undefined || body.afterId !== undefined) {
          const fromIdx = nextList.findIndex((i) => i.id === itemId);
          if (fromIdx !== -1) {
            const [moved] = nextList.splice(fromIdx, 1);
            if (body.beforeId) {
              const targetIdx = nextList.findIndex((i) => i.id === body.beforeId);
              if (targetIdx !== -1) nextList.splice(targetIdx, 0, moved);
              else nextList.push(moved);
            } else if (body.afterId) {
              const targetIdx = nextList.findIndex((i) => i.id === body.afterId);
              if (targetIdx !== -1) nextList.splice(targetIdx + 1, 0, moved);
              else nextList.push(moved);
            } else {
              nextList = [...nextList, moved];
            }
          }
        }
        queryClient.setQueryData<CardPageWithMetaDto>(cardQueryKey, {
          ...previous,
          checklists: nextList,
        });
      }
      return { previous };
    },
    onSuccess: () => {
      setEditingId(null);
    },
    onError: (err: Error, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(cardQueryKey, context.previous);
      }
      toast.error(err.message);
    },
    onSettled: invalidate,
  });

  const remove = useMutation({
    mutationFn: (itemId: string) =>
      api<{ ok: true }>(`/tasks/${taskId}/checklists/${itemId}`, {
        method: "DELETE",
      }),
    onMutate: async (itemId) => {
      await queryClient.cancelQueries({ queryKey: cardQueryKey });
      const previous = queryClient.getQueryData<CardPageWithMetaDto>(cardQueryKey);
      if (previous) {
        queryClient.setQueryData<CardPageWithMetaDto>(cardQueryKey, {
          ...previous,
          checklists: previous.checklists.filter((item) => item.id !== itemId),
        });
      }
      return { previous };
    },
    onError: (err: Error, _itemId, context) => {
      if (context?.previous) {
        queryClient.setQueryData(cardQueryKey, context.previous);
      }
      toast.error(err.message);
    },
    onSettled: invalidate,
  });

  const done = items.filter((i) => i.completed).length;
  const total = items.length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const writable = canEdit && !archived;

  function submitNew(e: React.FormEvent) {
    e.preventDefault();
    const title = draft.trim();
    if (!title) return;
    setDraft("");
    add.mutate(title);
  }

  function moveItem(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= items.length) return;
    const item = items[index];
    if (direction === -1) {
      const beforeId = items[targetIndex].id;
      const afterId = targetIndex > 0 ? items[targetIndex - 1].id : undefined;
      update.mutate({ itemId: item.id, body: { beforeId, afterId } });
    } else {
      const afterId = items[targetIndex].id;
      const beforeId = targetIndex < items.length - 1 ? items[targetIndex + 1].id : undefined;
      update.mutate({ itemId: item.id, body: { afterId, beforeId } });
    }
  }

  return (
    <Section
      title="Checklist"
      actions={
        total > 0 && (
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {done}/{total} ({pct}%)
          </span>
        )
      }
    >
      {total > 0 && (
        <Progress
          value={pct}
          aria-label={`Checklist progress: ${done} of ${total} completed`}
          className={cn(
            "h-1.5 [&_[data-slot=progress-indicator]]:transition-[transform,width]",
            done === total && "[&_[data-slot=progress-indicator]]:bg-done",
          )}
        />
      )}

      {items.length === 0 ? (
        <Empty className="border bg-card py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CheckSquare aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No checklist items yet</EmptyTitle>
            <EmptyDescription>
              {writable ? "Add steps below to track progress on this card." : "Nothing listed."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {items.map((item, index) => {
            const isEditing = editingId === item.id;
            const isTemp = item.id.startsWith("temp-");
            const isRemoving = remove.isPending && remove.variables === item.id;
            return (
              <li
                key={item.id}
                className="group flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm"
              >
                <Checkbox
                  checked={item.completed}
                  disabled={!writable || isTemp || isRemoving}
                  aria-label={`Mark "${item.title}" ${item.completed ? "incomplete" : "complete"}`}
                  onCheckedChange={(checked) =>
                    update.mutate({ itemId: item.id, body: { completed: checked === true } })
                  }
                />
                {isEditing ? (
                  <form
                    className="flex flex-1 items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const next = editingTitle.trim();
                      if (!next || next === item.title) {
                        setEditingId(null);
                        return;
                      }
                      update.mutate({ itemId: item.id, body: { title: next } });
                    }}
                  >
                    <Input
                      ref={editInputRef}
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingId(null);
                      }}
                      className="h-7 text-sm"
                      aria-label="Edit checklist item"
                    />
                    <Button type="submit" size="sm" variant="outline" disabled={update.isPending}>
                      Save
                    </Button>
                  </form>
                ) : (
                  <button
                    type="button"
                    disabled={!writable || isTemp}
                    onClick={() => {
                      if (!writable || isTemp) return;
                      setEditingId(item.id);
                      setEditingTitle(item.title);
                    }}
                    className={cn(
                      "flex-1 text-left wrap-anywhere",
                      item.completed && "text-muted-foreground line-through",
                      writable && !isTemp && "hover:underline",
                    )}
                  >
                    {item.title}
                  </button>
                )}

                {writable && !isEditing && !isTemp && (
                  <div className="flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={index === 0 || isRemoving}
                      aria-label={`Move "${item.title}" up`}
                      onClick={() => moveItem(index, -1)}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={index === items.length - 1 || isRemoving}
                      aria-label={`Move "${item.title}" down`}
                      onClick={() => moveItem(index, 1)}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={isRemoving}
                      aria-label={`Delete "${item.title}"`}
                      onClick={() => remove.mutate(item.id)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {writable && (
        <form onSubmit={submitNew} className="flex items-center gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add checklist item…"
            aria-label="New checklist item"
          />
          <Button type="submit" variant="outline" size="sm" disabled={!draft.trim()}>
            {add.isPending ? (
              <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
            ) : (
              <Plus data-icon="inline-start" aria-hidden="true" />
            )}
            Add
          </Button>
        </form>
      )}
    </Section>
  );
}
