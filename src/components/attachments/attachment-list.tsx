"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, Send, Trash2 } from "lucide-react";

import { ConfirmButton } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { EmailClientDialog } from "@/components/projects/email-client-dialog";
import { ToneBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/attachments";
import { formatDateTime } from "@/lib/dates";
import { type AttachmentDto, type CardPageDto, CLIENT_WORK_TYPE_LABELS } from "@/lib/domain";
import type { CardPageWithMetaDto } from "@/server/card-views";

import { FilePreview } from "./file-preview";

const href = (file: AttachmentDto) => `/api/attachments/${file.id}`;

/** The work as a client would read it in a sentence: "your cover", or the card's own name. */
function workName(card: CardPageDto) {
  const { title, client } = card.task;
  return client && title === CLIENT_WORK_TYPE_LABELS[client.type] ? title.toLowerCase() : title;
}

function File({ file, timeZone, card }: { file: AttachmentDto; timeZone: string; card?: CardPageDto }) {
  const queryClient = useQueryClient();
  const cardQueryKey = card
    ? (["projects", card.project.id, "cards", card.task.id] as const)
    : null;

  const remove = useMutation({
    mutationFn: () => api(`/attachments/${file.id}`, { method: "DELETE" }),
    meta: { success: "File removed" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });

  const toggleSent = useMutation({
    mutationFn: (sent: boolean) => api(`/attachments/${file.id}`, { method: "PATCH", body: { sent } }),
    meta: { success: file.sentToClientAt ? "Unmarked as sent" : "Marked as sent to client" },
    onMutate: async (sent) => {
      if (!cardQueryKey) return {};
      await queryClient.cancelQueries({ queryKey: cardQueryKey });
      const previous = queryClient.getQueryData<CardPageWithMetaDto>(cardQueryKey);
      if (previous) {
        queryClient.setQueryData<CardPageWithMetaDto>(cardQueryKey, {
          ...previous,
          attachments: previous.attachments.map((a) =>
            a.id === file.id ? { ...a, sentToClientAt: sent ? new Date().toISOString() : null } : a,
          ),
        });
      }
      return { previous };
    },
    onError: (_err, _sent, context) => {
      if (cardQueryKey && context?.previous) {
        queryClient.setQueryData(cardQueryKey, context.previous);
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });

  return (
    <li className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-3">
        <FilePreview name={file.name} href={href(file)} />
        <div className="flex min-w-0 flex-1 basis-56 flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={href(file)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium wrap-anywhere hover:underline"
            >
              {file.name}
            </a>
            {file.sentToClientAt && (
              <ToneBadge tone="theirs" icon={Send}>
                Sent to client
              </ToneBadge>
            )}
          </div>
          <span className="text-xs text-muted-foreground">
            {formatBytes(file.sizeBytes)}, {file.uploadedBy},{" "}
            <span className="tabular-nums">{formatDateTime(file.at, timeZone)}</span>
          </span>
          {file.sameAs && (
            <ToneBadge tone="alert" icon={Copy} className="mt-1 h-auto max-w-full whitespace-normal">
              Same file as the one added {formatDateTime(file.sameAs.at, timeZone)}
            </ToneBadge>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {file.canMarkSent && card?.task.client && (
            <EmailClientDialog
              trigger="Send to client"
              size="sm"
              projectId={card.project.id}
              bookTitle={card.project.bookTitle}
              file={{ id: file.id, name: file.name }}
              card={{
                id: card.task.id,
                work: workName(card),
                inWaiting: card.task.stage === "waiting",
                files: card.attachments,
              }}
            />
          )}
          {file.canMarkSent && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={toggleSent.isPending}
              onClick={() => toggleSent.mutate(!file.sentToClientAt)}
            >
              {file.sentToClientAt ? "Unmark sent" : "Mark sent"}
            </Button>
          )}
          <Button asChild variant="ghost" size="icon-sm">
            <a href={href(file)} download aria-label={`Download ${file.name}`} title="Download">
              <Download aria-hidden="true" />
            </a>
          </Button>
          {file.canRemove && (
            <ConfirmButton
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete ${file.name}`}
              disabled={remove.isPending}
              title="Delete this file?"
              description={`${file.name} is deleted for everyone and cannot be brought back.`}
              confirm="Delete file"
              onConfirm={() => remove.mutate()}
            >
              <Trash2 aria-hidden="true" />
            </ConfirmButton>
          )}
        </div>
      </div>
      <FormError error={remove.error ?? toggleSent.error} />
    </li>
  );
}

export function AttachmentList({
  files,
  timeZone,
  card,
}: {
  files: AttachmentDto[];
  timeZone: string;
  /** The card they are on, so a file on client work can be sent to the client. */
  card?: CardPageDto;
}) {
  return (
    <ul className="divide-y text-sm">
      {files.map((file) => (
        <File key={file.id} file={file} timeZone={timeZone} card={card} />
      ))}
    </ul>
  );
}
