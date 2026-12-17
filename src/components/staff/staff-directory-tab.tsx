"use client";

import { Eye, EyeOff, KeyRound, LogOut, Pencil, Plus, RefreshCw, Search, ShieldAlert, UserCheck, UserX } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { ConfirmButton } from "@/components/form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { DEPARTMENT_LABELS, DEPARTMENTS, type Department } from "@/lib/roles";
import type { RoleAdminDto } from "@/server/roles-admin";
import type { StaffDirectoryDto } from "@/server/staff";

function generateStrongPassword(length = 16): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

type Props = {
  selfId: string;
  timeZone: string;
  canManageStaff: boolean;
  staff: StaffDirectoryDto[];
  roles: RoleAdminDto[];
  onRefresh: () => Promise<void>;
};

export function StaffDirectoryTab({ selfId, timeZone, canManageStaff, staff, roles, onRefresh }: Props) {
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState<string>("all");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("active");

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<StaffDirectoryDto | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<StaffDirectoryDto | null>(null);

  const [saving, setSaving] = useState(false);

  // Create / Edit form state
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);
  const [primaryRoleId, setPrimaryRoleId] = useState<string>("");
  const [department, setDepartment] = useState<string>("none");
  const [managedDepts, setManagedDepts] = useState<Department[]>([]);
  const [reportsToId, setReportsToId] = useState<string>("none");
  const [secondaryMgrIds, setSecondaryMgrIds] = useState<string[]>([]);
  const [bypassIp, setBypassIp] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staff.filter((member) => {
      if (statusFilter === "active" && !member.isActive) return false;
      if (statusFilter === "inactive" && member.isActive) return false;
      if (deptFilter !== "all" && member.department !== deptFilter) return false;
      if (roleFilter !== "all" && !member.roles.some((r) => r.id === roleFilter)) return false;
      if (q && !member.name.toLowerCase().includes(q) && !member.email.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [staff, search, deptFilter, roleFilter, statusFilter]);

  function openCreate() {
    const defaultRole = roles.find((r) => r.slug === "employee") ?? roles[0];
    setName("");
    setEmail("");
    setPassword("");
    setSelectedRoleIds(defaultRole ? [defaultRole.id] : []);
    setPrimaryRoleId(defaultRole?.id ?? "");
    setDepartment("none");
    setManagedDepts([]);
    setReportsToId("none");
    setSecondaryMgrIds([]);
    setBypassIp(false);
    setCreateOpen(true);
  }

  function openEdit(member: StaffDirectoryDto) {
    const roleIds = member.roles.map((r) => r.id);
    const primary = member.roles.find((r) => r.isPrimary)?.id ?? roleIds[0] ?? "";
    setName(member.name);
    setSelectedRoleIds(roleIds);
    setPrimaryRoleId(primary);
    setDepartment(member.department ?? "none");
    setManagedDepts(member.managedDepartments ?? []);
    setReportsToId(member.reportsToId ?? "none");
    setSecondaryMgrIds(member.secondaryManagerIds ?? []);
    setBypassIp(member.bypassIpAllowlist);
    setEditTarget(member);
  }

  function toggleRole(roleId: string) {
    setSelectedRoleIds((prev) => {
      const exists = prev.includes(roleId);
      const next = exists ? prev.filter((id) => id !== roleId) : [...prev, roleId];
      if (!next.includes(primaryRoleId)) {
        setPrimaryRoleId(next[0] ?? "");
      }
      return next;
    });
  }

  function toggleManagedDept(dept: Department) {
    setManagedDepts((prev) =>
      prev.includes(dept) ? prev.filter((d) => d !== dept) : [...prev, dept],
    );
  }

  function toggleSecondaryMgr(mgrId: string) {
    setSecondaryMgrIds((prev) =>
      prev.includes(mgrId) ? prev.filter((id) => id !== mgrId) : [...prev, mgrId],
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (selectedRoleIds.length === 0) {
      toast.error("Select at least one role");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          password,
          roleIds: selectedRoleIds,
          primaryRoleId: primaryRoleId || selectedRoleIds[0],
          department: department === "none" ? null : department,
          managedDepartments: managedDepts,
          reportsToId: reportsToId === "none" ? null : reportsToId,
          secondaryManagerIds: secondaryMgrIds,
          bypassIpAllowlist: bypassIp,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create staff");
      toast.success(`Added ${data.name}`);
      setCreateOpen(false);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create staff");
    } finally {
      setSaving(false);
    }
  }

  async function handleEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget || selectedRoleIds.length === 0) {
      toast.error("Select at least one role");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/staff/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          roleIds: selectedRoleIds,
          primaryRoleId: primaryRoleId || selectedRoleIds[0],
          department: department === "none" ? null : department,
          managedDepartments: managedDepts,
          reportsToId: reportsToId === "none" ? null : reportsToId,
          secondaryManagerIds: secondaryMgrIds,
          bypassIpAllowlist: bypassIp,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to update staff");
      toast.success(`Updated ${data.name}`);
      setEditTarget(null);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update staff");
    } finally {
      setSaving(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!passwordTarget) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/staff/${passwordTarget.id}/password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to reset password");
      toast.success(`Password reset for ${passwordTarget.name}`);
      setPasswordTarget(null);
      setNewPassword("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reset password");
    } finally {
      setSaving(false);
    }
  }

  async function handleRevokeSessions(member: StaffDirectoryDto) {
    try {
      const res = await fetch(`/api/staff/${member.id}/sessions`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to revoke sessions");
      toast.success(`Revoked ${data.revokedCount} session(s) for ${member.name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to revoke sessions");
    }
  }

  async function handleToggleActive(member: StaffDirectoryDto) {
    try {
      const res = await fetch(`/api/staff/${member.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !member.isActive }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to update status");
      toast.success(member.isActive ? `Deactivated ${member.name}` : `Reactivated ${member.name}`);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update status");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle className="text-base">Staff Directory ({filtered.length})</CardTitle>
          {canManageStaff && (
            <Button size="sm" onClick={openCreate}>
              <Plus data-icon="inline-start" aria-hidden="true" />
              Add Staff
            </Button>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <div className="relative">
              <Search className="text-muted-foreground absolute top-2.5 left-2.5 h-4 w-4" />
              <Input
                placeholder="Search name or email..."
                aria-label="Search staff by name or email"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8"
              />
            </div>
            <Select value={roleFilter} onValueChange={setRoleFilter}>
              <SelectTrigger aria-label="Filter by role">
                <SelectValue placeholder="All roles" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All roles</SelectItem>
                  {roles.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <Select value={deptFilter} onValueChange={setDeptFilter}>
              <SelectTrigger aria-label="Filter by department">
                <SelectValue placeholder="All departments" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">All departments</SelectItem>
                  {DEPARTMENTS.map((d) => (
                    <SelectItem key={d} value={d}>
                      {DEPARTMENT_LABELS[d]}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger aria-label="Filter by status">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="active">Active only</SelectItem>
                  <SelectItem value="inactive">Inactive only</SelectItem>
                  <SelectItem value="all">All statuses</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Member</TableHead>
                  <TableHead>Roles</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Reports To</TableHead>
                  <TableHead>Last Login</TableHead>
                  <TableHead>Status</TableHead>
                  {canManageStaff && <TableHead className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={canManageStaff ? 7 : 6} className="py-8">
                      <Empty>
                        <EmptyHeader>
                          <EmptyTitle>No staff members match the current filters.</EmptyTitle>
                        </EmptyHeader>
                      </Empty>
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((member) => {
                    const manager = member.reportsToId ? staffById.get(member.reportsToId) : null;
                    return (
                      <TableRow key={member.id}>
                        <TableCell>
                          <div className="flex flex-col">
                            <span className="font-medium">
                              {member.name}
                              {member.id === selfId && (
                                <span className="text-muted-foreground ml-1.5 text-xs">(You)</span>
                              )}
                            </span>
                            <span className="text-muted-foreground text-xs">{member.email}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {member.roles.map((r) => (
                              <Badge key={r.id} variant={r.isPrimary ? "default" : "secondary"}>
                                {r.name}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-0.5 text-xs">
                            <span>{member.department ? DEPARTMENT_LABELS[member.department] : "—"}</span>
                            {member.managedDepartments.length > 0 && (
                              <span className="text-muted-foreground">
                                Leads: {member.managedDepartments.map((d) => DEPARTMENT_LABELS[d]).join(", ")}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">
                          <div className="flex flex-col gap-0.5">
                            <span>{manager ? manager.name : "—"}</span>
                            {member.secondaryManagerIds.length > 0 && (
                              <span className="text-muted-foreground text-xs">
                                +{member.secondaryManagerIds.length} dotted-line
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {member.lastLoginAt
                            ? formatDateTime(member.lastLoginAt, timeZone)
                            : "Never"}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <Badge variant={member.isActive ? "outline" : "destructive"}>
                              {member.isActive ? "Active" : "Inactive"}
                            </Badge>
                            {member.bypassIpAllowlist && (
                              <span title="Bypasses IP Allowlist" className="inline-flex">
                                <ShieldAlert className="text-theirs h-3.5 w-3.5" aria-hidden="true" />
                              </span>
                            )}
                          </div>
                        </TableCell>
                        {canManageStaff && (
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Edit member"
                                aria-label={`Edit ${member.name}`}
                                onClick={() => openEdit(member)}
                              >
                                <Pencil className="h-4 w-4" aria-hidden="true" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Reset password"
                                aria-label={`Reset password for ${member.name}`}
                                onClick={() => {
                                  setNewPassword("");
                                  setShowNewPassword(false);
                                  setPasswordTarget(member);
                                }}
                              >
                                <KeyRound className="h-4 w-4" aria-hidden="true" />
                              </Button>
                              <ConfirmButton
                                variant="ghost"
                                size="icon"
                                title={`Revoke active sessions for ${member.name}?`}
                                description="They will be signed out immediately on all devices and must sign in again."
                                confirm="Revoke sessions"
                                aria-label={`Revoke active sessions for ${member.name}`}
                                onConfirm={() => handleRevokeSessions(member)}
                              >
                                <LogOut className="h-4 w-4" aria-hidden="true" />
                              </ConfirmButton>
                              {member.id !== selfId && (
                                <ConfirmButton
                                  variant="ghost"
                                  size="icon"
                                  title={`${member.isActive ? "Deactivate" : "Reactivate"} ${member.name}?`}
                                  description={
                                    member.isActive
                                      ? "They will no longer be able to sign in or be assigned work."
                                      : "They will be able to sign in again."
                                  }
                                  confirm={member.isActive ? "Deactivate" : "Reactivate"}
                                  confirmVariant={member.isActive ? "destructive" : "default"}
                                  aria-label={`${member.isActive ? "Deactivate" : "Reactivate"} ${member.name}`}
                                  onConfirm={() => handleToggleActive(member)}
                                >
                                  {member.isActive ? (
                                    <UserX className="text-destructive h-4 w-4" aria-hidden="true" />
                                  ) : (
                                    <UserCheck className="text-done h-4 w-4" aria-hidden="true" />
                                  )}
                                </ConfirmButton>
                              )}
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Create Staff Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Add Staff Member</DialogTitle>
            <DialogDescription>
              Create a new staff account, assign one or more roles, and set reporting lines.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel>Full Name</FieldLabel>
                <Input value={name} onChange={(e) => setName(e.target.value)} required />
              </Field>
              <Field>
                <FieldLabel>Email</FieldLabel>
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </Field>
              <Field>
                <FieldLabel>Initial Password (min 12 chars)</FieldLabel>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Input
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      minLength={12}
                      required
                      className="pr-9"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute top-0 right-0 h-9 w-9"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowPassword((v) => !v)}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setPassword(generateStrongPassword());
                      setShowPassword(true);
                    }}
                  >
                    <RefreshCw data-icon="inline-start" aria-hidden="true" />
                    Generate
                  </Button>
                </div>
              </Field>
              <Field>
                <FieldLabel>Assigned Roles</FieldLabel>
                <div className="grid grid-cols-1 gap-2 rounded-md border p-3 sm:grid-cols-2">
                  {roles.map((r) => (
                    <label key={r.id} className="flex cursor-pointer items-center gap-2 text-sm">
                      <Checkbox
                        checked={selectedRoleIds.includes(r.id)}
                        onCheckedChange={() => toggleRole(r.id)}
                      />
                      <span>{r.name}</span>
                    </label>
                  ))}
                </div>
              </Field>
              {selectedRoleIds.length > 1 && (
                <Field>
                  <FieldLabel>Primary Role</FieldLabel>
                  <Select value={primaryRoleId} onValueChange={setPrimaryRoleId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {selectedRoleIds.map((rid) => {
                          const role = roles.find((r) => r.id === rid);
                          return role ? (
                            <SelectItem key={rid} value={rid}>
                              {role.name}
                            </SelectItem>
                          ) : null;
                        })}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Department</FieldLabel>
                  <Select value={department} onValueChange={setDepartment}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="none">None</SelectItem>
                        {DEPARTMENTS.map((d) => (
                          <SelectItem key={d} value={d}>
                            {DEPARTMENT_LABELS[d]}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>Primary Manager</FieldLabel>
                  <Select value={reportsToId} onValueChange={setReportsToId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="none">No manager (Top-level)</SelectItem>
                        {staff
                          .filter((s) => s.isActive)
                          .map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.name}
                            </SelectItem>
                          ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Field>
                <FieldLabel>Managed Departments (for Dept Heads)</FieldLabel>
                <div className="flex flex-wrap gap-3 rounded-md border p-3">
                  {DEPARTMENTS.map((d) => (
                    <label key={d} className="flex cursor-pointer items-center gap-1.5 text-sm">
                      <Checkbox
                        checked={managedDepts.includes(d)}
                        onCheckedChange={() => toggleManagedDept(d)}
                      />
                      <span>{DEPARTMENT_LABELS[d]}</span>
                    </label>
                  ))}
                </div>
              </Field>
              <Field>
                <FieldLabel>Dotted-line Secondary Managers</FieldLabel>
                <div className="grid max-h-32 grid-cols-1 gap-1.5 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
                  {staff
                    .filter((s) => s.isActive && s.id !== reportsToId)
                    .map((s) => (
                      <label key={s.id} className="flex cursor-pointer items-center gap-2 text-sm">
                        <Checkbox
                          checked={secondaryMgrIds.includes(s.id)}
                          onCheckedChange={() => toggleSecondaryMgr(s.id)}
                        />
                        <span className="truncate">{s.name}</span>
                      </label>
                    ))}
                </div>
              </Field>
              <div className="flex items-center justify-between rounded-md border p-3">
                <div className="flex flex-col">
                  <span className="text-sm font-medium">Bypass Office IP Allowlist</span>
                  <span className="text-muted-foreground text-xs">
                    Allow sign-in from any IP even when the allowlist is enabled.
                  </span>
                </div>
                <Switch
                  checked={bypassIp}
                  onCheckedChange={setBypassIp}
                  aria-label="Bypass Office IP Allowlist"
                />
              </div>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Creating..." : "Create Staff"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Staff Dialog */}
      <Dialog open={Boolean(editTarget)} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit {editTarget?.name}</DialogTitle>
            <DialogDescription>
              Update roles, department ownership, reporting hierarchy, and security flags.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEdit} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel>Full Name</FieldLabel>
                <Input value={name} onChange={(e) => setName(e.target.value)} required />
              </Field>
              <Field>
                <FieldLabel>Assigned Roles</FieldLabel>
                <div className="grid grid-cols-1 gap-2 rounded-md border p-3 sm:grid-cols-2">
                  {roles.map((r) => (
                    <label key={r.id} className="flex cursor-pointer items-center gap-2 text-sm">
                      <Checkbox
                        checked={selectedRoleIds.includes(r.id)}
                        onCheckedChange={() => toggleRole(r.id)}
                      />
                      <span>{r.name}</span>
                    </label>
                  ))}
                </div>
              </Field>
              {selectedRoleIds.length > 1 && (
                <Field>
                  <FieldLabel>Primary Role</FieldLabel>
                  <Select value={primaryRoleId} onValueChange={setPrimaryRoleId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {selectedRoleIds.map((rid) => {
                          const role = roles.find((r) => r.id === rid);
                          return role ? (
                            <SelectItem key={rid} value={rid}>
                              {role.name}
                            </SelectItem>
                          ) : null;
                        })}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Department</FieldLabel>
                  <Select value={department} onValueChange={setDepartment}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="none">None</SelectItem>
                        {DEPARTMENTS.map((d) => (
                          <SelectItem key={d} value={d}>
                            {DEPARTMENT_LABELS[d]}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>Primary Manager</FieldLabel>
                  <Select value={reportsToId} onValueChange={setReportsToId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="none">No manager (Top-level)</SelectItem>
                        {staff
                          .filter((s) => s.isActive && s.id !== editTarget?.id)
                          .map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.name}
                            </SelectItem>
                          ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Field>
                <FieldLabel>Managed Departments</FieldLabel>
                <div className="flex flex-wrap gap-3 rounded-md border p-3">
                  {DEPARTMENTS.map((d) => (
                    <label key={d} className="flex cursor-pointer items-center gap-1.5 text-sm">
                      <Checkbox
                        checked={managedDepts.includes(d)}
                        onCheckedChange={() => toggleManagedDept(d)}
                      />
                      <span>{DEPARTMENT_LABELS[d]}</span>
                    </label>
                  ))}
                </div>
              </Field>
              <Field>
                <FieldLabel>Dotted-line Secondary Managers</FieldLabel>
                <div className="grid max-h-32 grid-cols-1 gap-1.5 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
                  {staff
                    .filter((s) => s.isActive && s.id !== editTarget?.id && s.id !== reportsToId)
                    .map((s) => (
                      <label key={s.id} className="flex cursor-pointer items-center gap-2 text-sm">
                        <Checkbox
                          checked={secondaryMgrIds.includes(s.id)}
                          onCheckedChange={() => toggleSecondaryMgr(s.id)}
                        />
                        <span className="truncate">{s.name}</span>
                      </label>
                    ))}
                </div>
              </Field>
              <div className="flex items-center justify-between rounded-md border p-3">
                <div className="flex flex-col">
                  <span className="text-sm font-medium">Bypass Office IP Allowlist</span>
                  <span className="text-muted-foreground text-xs">
                    Allow sign-in from any IP even when the allowlist is enabled.
                  </span>
                </div>
                <Switch
                  checked={bypassIp}
                  onCheckedChange={setBypassIp}
                  aria-label="Bypass Office IP Allowlist"
                />
              </div>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Password Dialog */}
      <Dialog
        open={Boolean(passwordTarget)}
        onOpenChange={(open) => !open && setPasswordTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reset Password for {passwordTarget?.name}</DialogTitle>
            <DialogDescription>
              Setting a new password will sign this staff member out of all other sessions.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleResetPassword} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel>New Password (min 12 chars)</FieldLabel>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Input
                      type={showNewPassword ? "text" : "password"}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      minLength={12}
                      required
                      className="pr-9"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute top-0 right-0 h-9 w-9"
                      aria-label={showNewPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowNewPassword((v) => !v)}
                    >
                      {showNewPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setNewPassword(generateStrongPassword());
                      setShowNewPassword(true);
                    }}
                  >
                    <RefreshCw data-icon="inline-start" aria-hidden="true" />
                    Generate
                  </Button>
                </div>
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPasswordTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Resetting..." : "Reset Password"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
