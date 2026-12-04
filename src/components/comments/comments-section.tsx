"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageSquarePlus, Trash2, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { toast } from "sonner";

import { AttachmentList } from "@/components/attachments/attachment-list";
import { FileButton, uploadFiles } from "@/components/attachments/upload";
import { ConfirmButton } from "@/components/form-dialog";
import { FormError, SubmitButton } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { SensitiveWarning } from "@/components/sensitive-warning";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/attachments";
import { formatDateTime } from "@/lib/dates";
import type { AttachmentDto, CardPageDto, CommentDto } from "@/lib/domain";
import { useUnsavedWarning } from "@/lib/unsaved";

import { RichText } from "./rich-text";

// The editor is only fetched by someone who starts writing.
const CommentEditor = dynamic(
  () => import("./comment-editor").then((module) => module.CommentEditor),
  { ssr: false, loading: () => <Skeleton className="h-36 w-full" /> },
);

function Composer({ card, onClose }: { card: CardPageDto; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [doc, setDoc] = useState<object | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  useUnsavedWarning(doc !== null || files.length > 0);

  const save = useMutation({
    mutationFn: async () => {
      const { id } = await api<{ id: string }>(`/tasks/${card.task.id}/comments`, {
        method: "POST",
        body: { body: doc },
      });
      return uploadFiles(card.task.id, files, id);
    },
    meta: { success: "Comment saved" },
    onSuccess: async (failed) => {
      // The comment itself is saved, so say which files did not go with it.
      for (const reason of failed) toast.error(reason);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onClose();
    },
  });

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <SensitiveWarning />
      <p className="text-sm text-muted-foreground">
        Staff only. Everyone who can see this card can read it. Never part of what a client hears.
      </p>
      <CommentEditor
        people={card.mentionable}
        onChange={(next) => {
          save.reset();
          setDoc(next);
        }}
      />
      {files.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {files.map((file, index) => (
            <li key={`${index}-${file.name}`} className="flex items-center gap-2">
              <span className="wrap-anywhere">
                {file.name} <span className="text-muted-foreground">({formatBytes(file.size)})</span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Leave out ${file.name}`}
                onClick={() => setFiles((was) => was.filter((_, place) => place !== index))}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <FormError error={save.error} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton pending={save.isPending} disabled={doc === null}>
          Save comment
        </SubmitButton>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <FileButton
          label="Attach files"
          variant="ghost"
          onChoose={(chosen) => setFiles((was) => [...was, ...chosen])}
        />
      </div>
    </form>
  );
}

function Comment({
  comment,
  files,
  timeZone,
}: {
  comment: CommentDto;
  files: AttachmentDto[];
  timeZone: string;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api(`/comments/${comment.id}`, { method: "DELETE" }),
    meta: { success: "Comment deleted" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });
  const when = formatDateTime(comment.at, timeZone);

  return (
    <li className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm">
          <span className="font-semibold">{comment.authorName}</span>{" "}
          <span className="text-xs text-muted-foreground tabular-nums">{when}</span>
        </p>
        {comment.canDelete && (
          <ConfirmButton
            variant="ghost"
            size="icon-sm"
            aria-label={`Delete the comment by ${comment.authorName}, ${when}`}
            disabled={remove.isPending}
            title="Delete this comment?"
            description="It is removed for everyone, with any files added with it, and cannot be brought back."
            confirm="Delete comment"
            onConfirm={() => remove.mutate()}
          >
            <Trash2 aria-hidden="true" />
          </ConfirmButton>
        )}
      </div>
      <RichText doc={comment.body} />
      {files.length > 0 && <AttachmentList files={files} timeZone={timeZone} />}
      <FormError error={remove.error} />
    </li>
  );
}

export function CommentsSection({ card }: { card: CardPageDto }) {
  const [writing, setWriting] = useState(false);
  return (
    <Section
      title="Comments"
      actions={
        !writing && (
          <Button variant="outline" size="sm" onClick={() => setWriting(true)}>
            <MessageSquarePlus data-icon="inline-start" aria-hidden="true" />
            Add a comment
          </Button>
        )
      }
    >
      {card.comments.length === 0 ? (
        !writing && <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ol className="divide-y">
          {card.comments.map((comment) => (
            <Comment
              key={comment.id}
              comment={comment}
              files={card.attachments.filter((file) => file.commentId === comment.id)}
              timeZone={card.timeZone}
            />
          ))}
        </ol>
      )}
      {writing && <Composer card={card} onClose={() => setWriting(false)} />}
    </Section>
  );
}
