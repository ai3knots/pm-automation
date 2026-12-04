"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { ACCEPTED_FILES, fileRefusal } from "@/lib/attachments";

/** Sends files one at a time, and says which of them could not be added. */
export async function uploadFiles(taskId: string, files: File[], commentId?: string) {
  const failed: string[] = [];
  for (const file of files) {
    const refusal = fileRefusal(file.name, file.size);
    if (refusal) {
      failed.push(refusal);
      continue;
    }
    const form = new FormData();
    form.set("file", file);
    if (commentId) form.set("commentId", commentId);
    await api(`/tasks/${taskId}/attachments`, { method: "POST", body: form }).catch(
      (error: Error) => failed.push(`${file.name}: ${error.message}`),
    );
  }
  return failed;
}

/** A button that opens the file chooser. */
export function FileButton({
  label,
  pending,
  onChoose,
  ...button
}: Omit<React.ComponentProps<typeof Button>, "onClick"> & {
  label: string;
  pending?: boolean;
  onChoose: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button type="button" disabled={pending} {...button} onClick={() => input.current?.click()}>
        {pending ? (
          <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
        ) : (
          <Paperclip data-icon="inline-start" aria-hidden="true" />
        )}
        {pending ? "Uploading…" : label}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPTED_FILES}
        className="hidden"
        data-testid="file-input"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // So that choosing the same file again is noticed.
          event.target.value = "";
          if (files.length > 0) onChoose(files);
        }}
      />
    </>
  );
}

/** Adds files straight onto a card. */
export function AttachButton({
  taskId,
  label,
  variant = "outline",
  size,
}: {
  taskId: string;
  label: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  size?: React.ComponentProps<typeof Button>["size"];
}) {
  const queryClient = useQueryClient();
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      const failed = await uploadFiles(taskId, files);
      return { added: files.length - failed.length, failed };
    },
    onSuccess: async ({ added, failed }) => {
      for (const reason of failed) toast.error(reason);
      if (added > 0) toast.success(added === 1 ? "File added" : `${added} files added`);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });
  return (
    <FileButton
      label={label}
      variant={variant}
      size={size}
      pending={upload.isPending}
      onChoose={(files) => upload.mutate(files)}
    />
  );
}
