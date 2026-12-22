"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api";
import type { WorkspaceDto } from "@/lib/workspace";

// Under "clients", so deciding a suggestion (which refreshes clients) refreshes this too.
export const workspaceKey = (clientId: string) => ["clients", clientId, "workspace"];

export function useWorkspace(clientId: string, initial?: WorkspaceDto) {
  return useQuery({
    queryKey: workspaceKey(clientId),
    queryFn: () => api<WorkspaceDto>(`/clients/${clientId}/workspace`),
    initialData: initial,
    // The agent works in the background, so what it did shows without a reload.
    refetchInterval: 30_000,
  });
}

export function useWorkspaceChange(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/clients/${clientId}/workspace`, { method: "POST", body }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["clients", clientId] }),
  });
}

/** A held call is released or dropped; a change the agent made is taken back. */
export function useAgentAction(clientId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: Record<string, unknown> }) =>
      api(path, { method: "POST", body: body ?? {} }),
    onSettled: () => {
      for (const key of [["clients", clientId], ["projects"]]) queryClient.invalidateQueries({ queryKey: key });
    },
  });
}
