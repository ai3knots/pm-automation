"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, Trash2 } from "lucide-react";

import { ConfirmButton } from "@/components/form-dialog";
import { FormError } from "@/components/form-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/attachments";
import { formatDateTime } from "@/lib/dates";
import type { AttachmentDto } from "@/lib/domain";

const href = (file: AttachmentDto) => `/api/attachments/${file.id}`;

function File({ file, timeZone }: { file: AttachmentDto; timeZone: string }) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api(`/attachments/${file.id}`, { method: "DELETE" }),
    meta: { success: "File removed" },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
  });

  return (
    <li className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
      <div className="flex items-center gap-3">
        <Badge variant="secondary" className="w-14 justify-center">
          {file.kind}
        </Badge>
        <div className="flex min-w-0 grow flex-col">
          <a href={href(file)} download className="font-medium wrap-anywhere hover:underline">
            {file.name}
          </a>
          <span className="text-xs text-muted-foreground">
            {formatBytes(file.sizeBytes)}, {file.uploadedBy},{" "}
            <span className="tabular-nums">{formatDateTime(file.at, timeZone)}</span>
          </span>
        </div>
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
      <FormError error={remove.error} />
    </li>
  );
}

export function AttachmentList({ files, timeZone }: { files: AttachmentDto[]; timeZone: string }) {
  return (
    <ul className="divide-y text-sm">
      {files.map((file) => (
        <File key={file.id} file={file} timeZone={timeZone} />
      ))}
    </ul>
  );
}
