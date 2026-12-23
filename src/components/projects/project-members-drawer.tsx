"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, UserPlus, Users, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmButton } from "@/components/form-dialog";
import { FormError, SelectField } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import type { PersonRef } from "@/lib/domain";
import { ROLE_LABELS, type StaffRole } from "@/lib/roles";
import type { ProjectMemberDto } from "@/server/project-members";

export function ProjectMembersDrawer({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const [inviteId, setInviteId] = useState("");
  const [reassignTarget, setReassignTarget] = useState<ProjectMemberDto | null>(null);
  const [reassignToId, setReassignToId] = useState("");
  const queryClient = useQueryClient();

  const membersQuery = useQuery({
    queryKey: ["projects", projectId, "members"],
    queryFn: () => api<{ members: ProjectMemberDto[]; canManage: boolean; staff: PersonRef[] }>(`/projects/${projectId}/members`),
    enabled: open,
  });

  const members = membersQuery.data?.members ?? [];
  const canManage = membersQuery.data?.canManage ?? false;
  const allStaff = membersQuery.data?.staff ?? [];
  const memberIds = new Set(members.map((m) => m.id));
  const inviteChoices = allStaff.filter((s) => !memberIds.has(s.id));

  const invite = useMutation({
    mutationFn: (staffId: string) =>
      api<{ members: ProjectMemberDto[] }>(`/projects/${projectId}/members`, {
        method: "POST",
        body: { staffIds: [staffId] },
      }),
    onSuccess: () => {
      toast.success("Team member added");
      setInviteId("");
      queryClient.invalidateQueries({ queryKey: ["projects", projectId, "members"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: async ({
      member,
      replacementId,
    }: {
      member: ProjectMemberDto;
      replacementId?: string;
    }) => {
      const response = await fetch(`/api/projects/${projectId}/members/${member.id}`, {
        method: "DELETE",
        headers: replacementId ? { "content-type": "application/json" } : undefined,
        body: replacementId ? JSON.stringify({ reassignToId: replacementId }) : undefined,
      });
      const data = await response.json().catch(() => null);
      if (response.status === 409) {
        return { conflict: true as const, member };
      }
      if (!response.ok) {
        throw new Error(data?.error ?? "Could not remove member");
      }
      return { conflict: false as const, reassignedCount: data?.reassignedCount ?? 0 };
    },
    onSuccess: (result) => {
      if (result.conflict) {
        setReassignTarget(result.member);
        setReassignToId("");
        return;
      }
      setReassignTarget(null);
      setReassignToId("");
      toast.success(
        result.reassignedCount > 0
          ? `Member removed and ${result.reassignedCount} open card(s) reassigned`
          : "Member removed from project",
      );
      queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["projects", projectId, "members"] });
      queryClient.invalidateQueries({ queryKey: ["projects", projectId, "board"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const replacementChoices = allStaff.filter((s) => s.id !== reassignTarget?.id);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <Users data-icon="inline-start" aria-hidden="true" />
          Team
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-lg">
        <DialogHeader className="pr-8">
          <DialogTitle>Project team</DialogTitle>
          <DialogDescription>
            Everyone working on this project.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-5">
          <FormError error={membersQuery.error} />

          {inviteChoices.length > 0 && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (inviteId) invite.mutate(inviteId);
              }}
              className="flex items-end gap-2 rounded-xl border bg-card p-3"
            >
              <div className="flex-1">
                <SelectField
                  label="Invite staff"
                  placeholder="Choose a person…"
                  value={inviteId}
                  onChange={setInviteId}
                  options={inviteChoices.map((s) => ({
                    value: s.id,
                    label: s.name,
                  }))}
                  disabled={invite.isPending}
                />
              </div>
              <Button type="submit" size="sm" disabled={!inviteId || invite.isPending}>
                {invite.isPending ? (
                  <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
                ) : (
                  <UserPlus data-icon="inline-start" aria-hidden="true" />
                )}
                Invite
              </Button>
            </form>
          )}

          {reassignTarget && (
            <Alert className="border-theirs/30 bg-theirs-surface text-theirs">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>Reassign open cards before removing</AlertTitle>
              <AlertDescription className="flex flex-col gap-3">
                <p>
                  {reassignTarget.name} still owns {reassignTarget.openCards} open card(s) on this
                  project. Choose who should take them over before removing:
                </p>
                <SelectField
                  label="Reassign open cards to"
                  placeholder="Choose replacement…"
                  value={reassignToId}
                  onChange={setReassignToId}
                  options={replacementChoices.map((s) => ({ value: s.id, label: s.name }))}
                  disabled={remove.isPending}
                />
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={!reassignToId || remove.isPending}
                    onClick={() =>
                      remove.mutate({ member: reassignTarget, replacementId: reassignToId })
                    }
                  >
                    {remove.isPending && (
                      <Spinner data-icon="inline-start" role="presentation" aria-hidden="true" />
                    )}
                    Reassign & remove
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={remove.isPending}
                    onClick={() => setReassignTarget(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          {membersQuery.isLoading ? (
            <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Spinner role="presentation" aria-hidden="true" />
              Loading team…
            </div>
          ) : members.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No project members yet."
              description="People join when they are given a card."
            />
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {members.map((member) => (
                <li key={member.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium">{member.name}</span>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span>{ROLE_LABELS[member.role as StaffRole]}</span>
                      {member.department && <span>· {member.department}</span>}
                      {member.openCards > 0 && (
                        <Badge variant="outline" className="tabular-nums">
                          {member.openCards} open
                        </Badge>
                      )}
                    </div>
                  </div>
                  {canManage && (
                    <ConfirmButton
                      variant="ghost"
                      size="icon-sm"
                      disabled={remove.isPending}
                      aria-label={`Remove ${member.name} from project`}
                      title={`Remove ${member.name}?`}
                      description="They will lose explicit assignment on this project. If they own open cards, you will be asked to reassign them."
                      confirm="Remove"
                      onConfirm={() => remove.mutate({ member })}
                    >
                      <X aria-hidden="true" />
                    </ConfirmButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
