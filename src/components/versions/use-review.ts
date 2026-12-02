"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { api } from "@/lib/api";
import type { StaffDeliverableDto } from "@/lib/domain";

type Action =
  | "submit"
  | "approve"
  | "return"
  | "send"
  | "client_approve"
  | "client_changes"
  | "client_withdraw";

const SAID: Record<Action, string> = {
  submit: "Submitted for review",
  approve: "Approval recorded",
  return: "Back with the team",
  send: "Recorded as sent",
  client_approve: "Client approval recorded",
  client_changes: "Change request recorded",
  client_withdraw: "Decision withdrawn",
};

/** Sends a review or client-decision step for the version on screen. */
export function useReview(deliverable: StaffDeliverableDto, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { action: Action } & Record<string, unknown>) =>
      api(`/deliverables/${deliverable.id}/review`, {
        method: "POST",
        body: { ...body, version: deliverable.version },
      }),
    onSuccess: async (_data, body) => {
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      toast.success(SAID[body.action]);
      onDone?.();
    },
  });
}
