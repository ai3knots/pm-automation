"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { toast } from "sonner";

import { FormError } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/dates";
import type { MentionDto } from "@/lib/domain";

/** Comments that call on me. Nothing shows when there are none. */
export function Mentions({ mentions }: { mentions: MentionDto[] }) {
  const queryClient = useQueryClient();
  const dismiss = useMutation({
    mutationFn: (commentId: string) => api(`/mentions/${commentId}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Mention dismissed");
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
  if (mentions.length === 0) return null;

  return (
    <Section title="Mentions">
      <ul className="divide-y">
        {mentions.map((mention) => (
          <li
            key={mention.commentId}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
          >
            <div className="flex min-w-0 grow basis-64 flex-col gap-0.5">
              <span className="wrap-anywhere">
                {mention.authorName} mentioned you on{" "}
                <Link
                  href={`/projects/${mention.projectId}/tasks/${mention.taskId}#comment-${mention.commentId}`}
                  className="font-semibold hover:underline"
                >
                  {mention.taskTitle}
                </Link>
              </span>
              <span className="text-sm wrap-anywhere">{mention.excerpt}</span>
              <span className="text-sm text-muted-foreground">
                {mention.bookTitle}, {formatDate(mention.day)}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              aria-label={`Dismiss the mention by ${mention.authorName} on ${mention.taskTitle}`}
              disabled={dismiss.isPending && dismiss.variables === mention.commentId}
              onClick={() => dismiss.mutate(mention.commentId)}
            >
              {dismiss.isPending && dismiss.variables === mention.commentId && (
                <Spinner data-icon="inline-start" />
              )}
              Dismiss
            </Button>
          </li>
        ))}
      </ul>
      <FormError error={dismiss.error} />
    </Section>
  );
}
