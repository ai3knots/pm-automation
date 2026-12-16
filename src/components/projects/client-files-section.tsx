"use client";

import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";

import { FormError } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ProjectClientFileDto } from "@/lib/account-work";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/attachments";
import { formatDateTime } from "@/lib/dates";

const SOURCE_LABELS: Record<ProjectClientFileDto["source"], string> = {
  email: "By email",
  form: "On a form",
  upload: "Uploaded",
};

/** What the client has sent us, on email or the forms. Read only. */
export function ClientFilesSection({ projectId, timeZone }: { projectId: string; timeZone: string }) {
  const files = useQuery({
    queryKey: ["projects", projectId, "client-files"],
    queryFn: () => api<ProjectClientFileDto[]>(`/projects/${projectId}/client-files`),
  });

  return (
    <Section title="Files from the client" description="What they sent by email or on the forms.">
      <FormError error={files.error} />
      {!files.data ? (
        !files.error && <Skeleton className="h-16" />
      ) : files.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="divide-y text-sm">
          {files.data.map((file) => (
            <li key={file.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <div className="flex min-w-0 grow flex-col gap-0.5">
                <span className="font-medium wrap-anywhere">{file.name}</span>
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <Badge variant="secondary">{SOURCE_LABELS[file.source]}</Badge>
                  <span className="tabular-nums">{formatDateTime(file.receivedAt, timeZone)}</span>
                  {file.sizeBytes !== null && <span>{formatBytes(file.sizeBytes)}</span>}
                  {!file.stored && <span>Still in Google Drive</span>}
                </span>
              </div>
              {file.stored && (
                <Button asChild variant="ghost" size="icon-sm">
                  <a
                    href={`/api/projects/${projectId}/client-files/${file.id}`}
                    download
                    aria-label={`Download ${file.name}`}
                    title="Download"
                  >
                    <Download aria-hidden="true" />
                  </a>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
