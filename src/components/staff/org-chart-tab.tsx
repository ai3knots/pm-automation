"use client";

import { ChevronDown, ChevronRight, GitFork, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DEPARTMENT_LABELS } from "@/lib/roles";
import type { StaffDirectoryDto } from "@/server/staff";

type Props = {
  canManageStaff: boolean;
  staff: StaffDirectoryDto[];
  onRefresh: () => Promise<void>;
};

type TreeNode = {
  member: StaffDirectoryDto;
  children: TreeNode[];
};

export function OrgChartTab({ canManageStaff, staff, onRefresh }: Props) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [editingMember, setEditingMember] = useState<StaffDirectoryDto | null>(null);
  const [nextManagerId, setNextManagerId] = useState<string>("none");
  const [saving, setSaving] = useState(false);

  const activeStaff = useMemo(() => staff.filter((s) => s.isActive), [staff]);
  const staffById = useMemo(() => new Map(activeStaff.map((s) => [s.id, s])), [activeStaff]);

  const roots = useMemo(() => {
    const childrenMap = new Map<string, StaffDirectoryDto[]>();
    const rootMembers: StaffDirectoryDto[] = [];

    for (const member of activeStaff) {
      if (member.reportsToId && staffById.has(member.reportsToId)) {
        const list = childrenMap.get(member.reportsToId) ?? [];
        list.push(member);
        childrenMap.set(member.reportsToId, list);
      } else {
        rootMembers.push(member);
      }
    }

    const visited = new Set<string>();
    const buildNode = (member: StaffDirectoryDto): TreeNode => {
      visited.add(member.id);
      const kids = (childrenMap.get(member.id) ?? [])
        .filter((k) => !visited.has(k.id))
        .map(buildNode);
      return { member, children: kids };
    };

    return rootMembers.map(buildNode);
  }, [activeStaff, staffById]);

  function openChangeManager(member: StaffDirectoryDto) {
    setEditingMember(member);
    setNextManagerId(member.reportsToId ?? "none");
  }

  async function handleSaveManager(e: React.FormEvent) {
    e.preventDefault();
    if (!editingMember) return;
    setSaving(true);
    try {
      const res = await fetch("/api/staff/org-chart", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: editingMember.id,
          reportsToId: nextManagerId === "none" ? null : nextManagerId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to update reporting line");
      toast.success(`Updated manager for ${editingMember.name}`);
      setEditingMember(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update reporting line");
    } finally {
      setSaving(false);
    }
  }

  function renderNode(node: TreeNode, depth = 0) {
    const { member, children } = node;
    const isCollapsed = Boolean(collapsed[member.id]);
    const primaryRole = member.roles.find((r) => r.isPrimary) ?? member.roles[0];

    return (
      <div key={member.id} className="flex flex-col gap-2">
        <div
          className="bg-card flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 shadow-xs"
          style={{ marginLeft: `${Math.min(depth, 6) * 24}px` }}
        >
          <div className="flex items-center gap-2.5">
            {children.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-expanded={!isCollapsed}
                aria-label={isCollapsed ? `Expand ${member.name}'s reports` : `Collapse ${member.name}'s reports`}
                onClick={() =>
                  setCollapsed((prev) => ({ ...prev, [member.id]: !prev[member.id] }))
                }
              >
                {isCollapsed ? (
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>
            ) : (
              <span className="inline-block w-7" />
            )}

            <div className="flex flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{member.name}</span>
                {primaryRole && <Badge variant="secondary">{primaryRole.name}</Badge>}
                {member.department && (
                  <Badge variant="outline">{DEPARTMENT_LABELS[member.department]}</Badge>
                )}
                {children.length > 0 && (
                  <span className="text-muted-foreground flex items-center gap-1 text-xs">
                    <Users className="h-3 w-3" />
                    {children.length}
                  </span>
                )}
              </div>
              {member.secondaryManagerIds.length > 0 && (
                <span className="text-muted-foreground text-xs">
                  Dotted-line:{" "}
                  {member.secondaryManagerIds
                    .map((id) => staffById.get(id)?.name ?? "Manager")
                    .join(", ")}
                </span>
              )}
            </div>
          </div>

          {canManageStaff && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => openChangeManager(member)}
            >
              <GitFork data-icon="inline-start" aria-hidden="true" />
              Change Manager
            </Button>
          )}
        </div>

        {!isCollapsed && children.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Organization Hierarchy</CardTitle>
        <CardDescription>
          Multi-level reporting tree. Downline scopes (`downline`) automatically inherit all direct
          and indirect reports.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {roots.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No active staff found in your visibility scope.</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          roots.map((root) => renderNode(root, 0))
        )}
      </CardContent>

      <Dialog
        open={Boolean(editingMember)}
        onOpenChange={(open) => !open && setEditingMember(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Change Manager for {editingMember?.name}</DialogTitle>
            <DialogDescription>
              Circular reporting lines are automatically rejected.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveManager} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel>Reports To</FieldLabel>
                <Select value={nextManagerId} onValueChange={setNextManagerId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="none">No manager (Top-level)</SelectItem>
                      {activeStaff
                        .filter((s) => s.id !== editingMember?.id)
                        .map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingMember(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Update Manager"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
