"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api";
import type { StaffDeliverableDto } from "@/lib/domain";

/** Sends a review or client-decision step for the version on screen. */
export function useReview(deliverable: StaffDeliverableDto, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/deliverables/${deliverable.id}/review`, {
        method: "POST",
        body: { ...body, version: deliverable.version },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onDone?.();
    },
  });
}
