"use client";

import { useQuery } from "@tanstack/react-query";
import { OctagonAlert } from "lucide-react";

import { GuardedLink } from "@/components/layout/guarded-link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { type HealthDto, PITCH_BLOCK_LABELS, type PitchBlock } from "@/lib/health";

export const useHealth = (projectId: string, initialData?: HealthDto) =>
  useQuery({
    queryKey: ["projects", projectId, "health"],
    queryFn: () => api<HealthDto>(`/projects/${projectId}/health`),
    initialData,
  });

/** Which of the client's books stand in the way of offering them anything more. */
export function PitchReasons({ blocks }: { blocks: PitchBlock[] }) {
  return (
    <ul>
      {blocks.map((block) => (
        <li key={block.projectId} className="wrap-anywhere">
          <GuardedLink className="underline" href={`/projects/${block.projectId}`}>
            {block.bookTitle}
          </GuardedLink>{" "}
          {PITCH_BLOCK_LABELS[block.reason]}.
        </li>
      ))}
    </ul>
  );
}

/** Shown on every screen of a project while its client should not be sold to. */
export function PitchBanner({ projectId, clientName }: { projectId: string; clientName: string }) {
  const blocks = useHealth(projectId).data?.pitchBlocks ?? [];
  if (blocks.length === 0) return null;
  return (
    // A standing instruction, not something that has just happened.
    <Alert role="note" variant="destructive" className="border-destructive/30 bg-alert-surface">
      <OctagonAlert aria-hidden="true" />
      <AlertTitle className="wrap-anywhere">Do not offer {clientName} extra services</AlertTitle>
      <AlertDescription>
        <PitchReasons blocks={blocks} />
      </AlertDescription>
    </Alert>
  );
}
