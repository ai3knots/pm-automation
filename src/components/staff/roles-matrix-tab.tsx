"use client";

import { Copy, Plus, Save, ShieldCheck, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ConfirmButton } from "@/components/form-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  type AccessScope,
  CAPABILITIES,
  CAPABILITY_META,
  type Capability,
  type RoleTraits,
  SCOPE_LABELS,
} from "@/lib/rbac";
import type { RoleAdminDto } from "@/server/roles-admin";

type Props = {
  canManageRoles: boolean;
  roles: RoleAdminDto[];
  onRefresh: () => Promise<void>;
};

const TRAIT_LABELS: { key: keyof RoleTraits; label: string }[] = [
  { key: "isSystemAdmin", label: "System Admin (Full Access)" },
  { key: "canBePm", label: "Eligible as Project Manager" },
  { key: "canBeAm", label: "Eligible as Account Manager" },
  { key: "inProductionPool", label: "In AI Production Pool" },
  { key: "bypassIpAllowlist", label: "Bypass IP Allowlist" },
];

export function RolesMatrixTab({ canManageRoles, roles, onRefresh }: Props) {
  const [selectedRoleId, setSelectedRoleId] = useState<string>(roles[0]?.id ?? "");
  const [draftPerms, setDraftPerms] = useState<Partial<Record<Capability, AccessScope>>>({});
  const [draftTraits, setDraftTraits] = useState<RoleTraits | null>(null);
  const [saving, setSaving] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [duplicateFromId, setDuplicateFromId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [pendingSelectRole, setPendingSelectRole] = useState<RoleAdminDto | null>(null);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) ?? roles[0] ?? null,
    [roles, selectedRoleId],
  );

  const activePerms = useMemo(() => {
    if (!selectedRole) return {};
    return { ...selectedRole.permissions, ...draftPerms };
  }, [selectedRole, draftPerms]);

  const activeTraits = useMemo(() => {
    if (!selectedRole) {
      return {
        isSystemAdmin: false,
        canBePm: false,
        canBeAm: false,
        inProductionPool: false,
        bypassIpAllowlist: false,
      };
    }
    return draftTraits ?? selectedRole.traits;
  }, [selectedRole, draftTraits]);

  const isDirty = useMemo(() => {
    if (!selectedRole || selectedRole.isSystem) return false;
    const permsChanged = CAPABILITIES.some(
      (cap) => (activePerms[cap] ?? "none") !== (selectedRole.permissions[cap] ?? "none"),
    );
    const traitsChanged = TRAIT_LABELS.some(
      ({ key }) => activeTraits[key] !== selectedRole.traits[key],
    );
    return permsChanged || traitsChanged;
  }, [activePerms, activeTraits, selectedRole]);

  function applySelectRole(role: RoleAdminDto) {
    setSelectedRoleId(role.id);
    setDraftPerms({});
    setDraftTraits(null);
  }

  function selectRole(role: RoleAdminDto) {
    if (role.id === selectedRole?.id) return;
    if (isDirty) {
      setPendingSelectRole(role);
      return;
    }
    applySelectRole(role);
  }

  function openNewRole(sourceRole?: RoleAdminDto) {
    setDuplicateFromId(sourceRole?.id ?? null);
    setNewName(sourceRole ? `${sourceRole.name} (Custom)` : "");
    setNewDescription(sourceRole?.description ?? "");
    setCreateOpen(true);
  }

  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName,
          description: newDescription || null,
          duplicateFromRoleId: duplicateFromId ?? undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create role");
      toast.success(`Created role "${data.name}"`);
      setCreateOpen(false);
      await onRefresh();
      setSelectedRoleId(data.id);
      setDraftPerms({});
      setDraftTraits(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create role");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveMatrix() {
    if (!selectedRole || selectedRole.isSystem) return;
    setSaving(true);
    try {
      const permissionsPayload: Record<string, AccessScope | null> = {};
      for (const cap of CAPABILITIES) {
        permissionsPayload[cap] = activePerms[cap] ?? null;
      }
      const res = await fetch(`/api/roles/${selectedRole.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          traits: activeTraits,
          permissions: permissionsPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save role");
      toast.success(`Saved permissions for "${selectedRole.name}"`);
      setDraftPerms({});
      setDraftTraits(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save role");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteRole(role: RoleAdminDto) {
    try {
      const res = await fetch(`/api/roles/${role.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to delete role");
      toast.success(`Deleted role "${role.name}"`);
      const remaining = roles.filter((r) => r.id !== role.id);
      setSelectedRoleId(remaining[0]?.id ?? "");
      setDraftPerms({});
      setDraftTraits(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete role");
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <Card className="lg:col-span-4">
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Roles ({roles.length})</CardTitle>
            <CardDescription>Select a role to inspect or customize.</CardDescription>
            <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
          {canManageRoles && (
            <Button size="sm" onClick={() => openNewRole()}>
              <Plus data-icon="inline-start" aria-hidden="true" />
              New
            </Button>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {roles.map((role) => {
            const active = selectedRole?.id === role.id;
            return (
              <button
                key={role.id}
                type="button"
                onClick={() => selectRole(role)}
                className={`flex items-center justify-between rounded-md border p-3 text-left transition-colors ${
                  active ? "border-primary bg-muted/60" : "hover:bg-muted/30"
                }`}
              >
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{role.name}</span>
                    {role.isSystem && (
                      <Badge variant="outline" className="text-[10px]">
                        Preset
                      </Badge>
                    )}
                    <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
                  <span className="text-muted-foreground text-xs">
                    {role.staffCount} staff assigned
                  </span>
                  <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
                {role.traits.isSystemAdmin && (
                  <ShieldCheck className="text-primary h-4 w-4 shrink-0" />
                )}
              </button>
            );
          })}
        </CardContent>
      </Card>

      <Card className="lg:col-span-8">
        {selectedRole ? (
          <>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <CardTitle className="text-base">{selectedRole.name}</CardTitle>
                  <Badge variant={selectedRole.isSystem ? "secondary" : "default"}>
                    {selectedRole.isSystem ? "System Preset (Read-Only)" : "Custom Role"}
                  </Badge>
                  <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
                {selectedRole.description && (
                  <CardDescription>{selectedRole.description}</CardDescription>
                )}
                <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
              {canManageRoles && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openNewRole(selectedRole)}
                  >
                    <Copy data-icon="inline-start" aria-hidden="true" />
                    Duplicate Role
                  </Button>
                  {!selectedRole.isSystem && (
                    <>
                      <Button
                        size="sm"
                        disabled={!isDirty || saving}
                        onClick={handleSaveMatrix}
                      >
                        <Save data-icon="inline-start" aria-hidden="true" />
                        {saving ? "Saving..." : "Save Matrix"}
                      </Button>
                      <ConfirmButton
                        size="sm"
                        variant="destructive"
                        disabled={selectedRole.staffCount > 0}
                        aria-label={`Delete role ${selectedRole.name}`}
                        title={
                          selectedRole.staffCount > 0
                            ? "Reassign staff before deleting"
                            : `Delete "${selectedRole.name}"?`
                        }
                        description="This custom role and its permission matrix will be permanently deleted."
                        confirm="Delete role"
                        onConfirm={() => handleDeleteRole(selectedRole)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </ConfirmButton>
                    </>
                  )}
                  <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
              )}
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">Operational Traits</span>
                <div className="grid grid-cols-1 gap-2 rounded-md border p-3 sm:grid-cols-2">
                  {TRAIT_LABELS.map(({ key, label }) => (
                    <label key={key} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        disabled={selectedRole.isSystem || !canManageRoles}
                        checked={activeTraits[key]}
                        onCheckedChange={(checked) =>
                          setDraftTraits({ ...activeTraits, [key]: Boolean(checked) })
                        }
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                  <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
                <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>

              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Group</TableHead>
                      <TableHead>Capability</TableHead>
                      <TableHead className="w-44">Scope</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {CAPABILITIES.map((cap) => {
                      const meta = CAPABILITY_META[cap];
                      const currentScope = activePerms[cap] ?? "none";
                      const disabled = selectedRole.isSystem || !canManageRoles;
                      return (
                        <TableRow key={cap}>
                          <TableCell className="text-muted-foreground text-xs font-medium">
                            {meta.group}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-col">
                              <span className="text-sm">{meta.label}</span>
                              <span className="text-muted-foreground font-mono text-[11px]">
                                {cap}
                              </span>
                              <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
                          </TableCell>
                          <TableCell>
                            <Select
                              disabled={disabled}
                              value={currentScope}
                              onValueChange={(val) => {
                                setDraftPerms((prev) => ({
                                  ...prev,
                                  [cap]: val === "none" ? undefined : (val as AccessScope),
                                }));
                              }}
                            >
                              <SelectTrigger className="h-8" aria-label={`${meta.label} scope`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  <SelectItem value="none">No access</SelectItem>
                                  {meta.allowedScopes.map((scope) => (
                                    <SelectItem key={scope} value={scope}>
                                      {SCOPE_LABELS[scope]}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
            </CardContent>
          </>
        ) : (
          <CardContent className="py-12">
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No roles available.</EmptyTitle>
              </EmptyHeader>
            </Empty>
          </CardContent>
        )}
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {duplicateFromId ? "Duplicate Role" : "Create Custom Role"}
            </DialogTitle>
            <DialogDescription>
              Custom roles can be tailored across all {CAPABILITIES.length} capabilities and assigned to any staff
              member.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateRole} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel>Role Name</FieldLabel>
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} required />
              </Field>
              <Field>
                <FieldLabel>Description</FieldLabel>
                <Input
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Optional summary of responsibilities"
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Creating..." : "Create Role"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={Boolean(pendingSelectRole)}
        onOpenChange={(open) => !open && setPendingSelectRole(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved role changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to &ldquo;{selectedRole?.name}&rdquo;. Switching to{" "}
              &ldquo;{pendingSelectRole?.name}&rdquo; will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingSelectRole) applySelectRole(pendingSelectRole);
                setPendingSelectRole(null);
              }}
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
