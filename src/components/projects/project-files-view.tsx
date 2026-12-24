"use client";

import { useQuery } from "@tanstack/react-query";
import { Download, FileText } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";

import { FilePreview, FileThumb } from "@/components/attachments/file-preview";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { type HeadingProject, ProjectHeading } from "@/components/projects/project-heading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { setAddress } from "@/lib/address";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/attachments";
import { formatDateTime } from "@/lib/dates";
import type { ProjectFileDto } from "@/server/project-files";

type FileFilter = "all" | "from_client" | "sent_to_client" | "internal";

const FILTERS: { id: FileFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "from_client", label: "From client" },
  { id: "sent_to_client", label: "Sent to client" },
  { id: "internal", label: "Internal drafts" },
];

const VALID_FILTERS = new Set<FileFilter>(["all", "from_client", "sent_to_client", "internal"]);

/** Sent by the client, whether or not it has been put on a card. */
const isFromClient = (file: ProjectFileDto) => file.source !== null;

function sourceBadge(file: ProjectFileDto): { label: string; variant: "default" | "secondary" | "outline" } {
  if (isFromClient(file)) {
    return {
      label: file.source === "form" ? "Client form" : "From client",
      variant: "secondary",
    };
  }
  if (file.sentToClient) {
    return { label: "Sent to client", variant: "default" };
  }
  return { label: "Internal draft", variant: "outline" };
}

export function ProjectFilesView({
  project,
  timeZone,
  initialFiles,
}: {
  project: HeadingProject;
  timeZone: string;
  initialFiles: ProjectFileDto[];
}) {
  const searchParams = useSearchParams();
  // What the client sent is only there with the whole record. The team sees the files on its cards.
  const full = project.clientId !== undefined;
  const rawFilter = searchParams.get("filter") as FileFilter | null;
  const filter: FileFilter = rawFilter && VALID_FILTERS.has(rawFilter) ? rawFilter : "all";
  const { data, error } = useQuery({
    queryKey: ["projects", project.id, "files"],
    queryFn: () => api<{ files: ProjectFileDto[] }>(`/projects/${project.id}/files`),
    initialData: { files: initialFiles },
  });

  const shown = useMemo(() => {
    return data.files.filter((file) => {
      if (filter === "from_client") return isFromClient(file);
      if (filter === "sent_to_client") return file.kind === "attachment" && file.sentToClient;
      if (filter === "internal") return !isFromClient(file) && !file.sentToClient;
      return true;
    });
  }, [data.files, filter]);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ProjectHeading project={project} />
      <FormError error={error} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label="Filter project files"
          value={filter}
          onValueChange={(value) => {
            if (value) setAddress({ filter: value === "all" ? "" : value });
          }}
        >
          {FILTERS.filter((f) => full || f.id !== "from_client").map((f) => (
            <ToggleGroupItem key={f.id} value={f.id}>
              {f.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="text-xs text-muted-foreground tabular-nums">
          {shown.length} {shown.length === 1 ? "file" : "files"}
        </span>
      </div>

      {shown.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No files match this filter."
          description={
            data.files.length === 0
              ? full
                ? "Files sent by the client or attached to cards will appear here."
                : "Files attached to your cards will appear here."
              : "Try choosing another filter above."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">File</th>
                <th className="px-4 py-2.5 font-medium">Source</th>
                <th className="px-4 py-2.5 font-medium">Card</th>
                <th className="px-4 py-2.5 font-medium">Size</th>
                <th className="px-4 py-2.5 font-medium">Added</th>
                <th className="px-4 py-2.5 text-right font-medium">Download</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((file) => {
                const badge = sourceBadge(file);
                const downloadHref =
                  file.kind === "attachment"
                    ? `/api/attachments/${file.id}`
                    : `/api/projects/${project.id}/client-files/${file.id}`;
                return (
                  <tr key={`${file.kind}-${file.id}`} className="hover:bg-muted/30">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        {file.stored ? (
                          <FilePreview name={file.name} href={downloadHref} />
                        ) : (
                          <FileThumb name={file.name} href={null} />
                        )}
                        <span className="font-medium wrap-anywhere">{file.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </td>
                    <td className="px-4 py-2.5">
                      {file.taskId && file.taskTitle ? (
                        <Link
                          href={`/projects/${project.id}/tasks/${file.taskId}`}
                          className="text-primary wrap-anywhere hover:underline"
                        >
                          {file.taskTitle}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                      {file.sizeBytes !== null ? formatBytes(file.sizeBytes) : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground tabular-nums">
                      {formatDateTime(file.createdAt, timeZone)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {file.stored ? (
                        <Button variant="ghost" size="icon-sm" asChild>
                          <a
                            href={downloadHref}
                            download={file.name}
                            aria-label={`Download ${file.name}`}
                          >
                            <Download aria-hidden="true" />
                          </a>
                        </Button>
                      ) : (
                        <Badge variant="outline" asChild>
                          <Link href={`/projects/${project.id}/briefs`}>
                            In Google Drive — view on Brief
                          </Link>
                        </Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
