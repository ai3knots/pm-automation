"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Paperclip, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { ACCEPTED_FILES, fileRefusal } from "@/lib/attachments";
import { cn } from "@/lib/utils";

/** Sends files in parallel, and says which of them could not be added. */
export async function uploadFiles(taskId: string, files: File[], commentId?: string) {
  const results = await Promise.all(
    files.map(async (file): Promise<string | null> => {
      const refusal = fileRefusal(file.name, file.size);
      if (refusal) return refusal;
      const form = new FormData();
      form.set("file", file);
      if (commentId) form.set("commentId", commentId);
      try {
        await api(`/tasks/${taskId}/attachments`, { method: "POST", body: form });
        return null;
      } catch (error) {
        return `${file.name}: ${(error as Error).message}`;
      }
    }),
  );
  return results.filter((r): r is string => r !== null);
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

/** Drag-and-drop zone for attaching files onto a card. */
export function FileDropzone({ taskId }: { taskId: string }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [draggingOver, setDraggingOver] = useState(false);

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

  function handleFiles(files: File[]) {
    if (files.length === 0 || upload.isPending) return;
    upload.mutate(files);
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!draggingOver) setDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDraggingOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingOver(false);
        handleFiles([...e.dataTransfer.files]);
      }}
      className={cn(
        "flex items-center justify-between gap-3 rounded-lg border border-dashed px-3.5 py-2.5 text-sm transition-colors",
        draggingOver ? "border-primary bg-accent/50" : "bg-muted/30",
      )}
    >
      <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
        {upload.isPending ? (
          <Spinner className="size-4 shrink-0" aria-hidden="true" />
        ) : (
          <Upload className="size-4 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">
          {upload.isPending ? "Uploading files…" : "Drop files here to attach"}
        </span>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={upload.isPending}
        onClick={() => input.current?.click()}
      >
        Browse
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPTED_FILES}
        className="hidden"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          handleFiles(files);
        }}
      />
    </div>
  );
}
