"use client";

import { Plus, RefreshCw, Shield, Trash2 } from "lucide-react";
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
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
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
import type { IpAllowlistStateDto } from "@/server/ip-allowlist";

import type { AuditLogEntryDto } from "./staff-types";

type Props = {
  timeZone: string;
  detectedIp: string | null;
  canManageSecurity: boolean;
  canReadAudit: boolean;
  ipAllowlist: IpAllowlistStateDto | null;
  auditLogs: AuditLogEntryDto[];
  onRefresh: () => Promise<void>;
};

export function SecurityTab({
  timeZone,
  detectedIp,
  canManageSecurity,
  canReadAudit,
  ipAllowlist,
  auditLogs,
  onRefresh,
}: Props) {
  const [label, setLabel] = useState("");
  const [cidr, setCidr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [eventFilter, setEventFilter] = useState<string>("all");
  const [pendingAllowlistToggle, setPendingAllowlistToggle] = useState<boolean | null>(null);

  const eventTypes = useMemo(() => {
    return Array.from(new Set(auditLogs.map((l) => l.event))).sort();
  }, [auditLogs]);

  const filteredLogs = useMemo(() => {
    if (eventFilter === "all") return auditLogs;
    return auditLogs.filter((l) => l.event === eventFilter);
  }, [auditLogs, eventFilter]);

  async function handleToggleAllowlist(enabled: boolean) {
    try {
      const res = await fetch("/api/security/ip-allowlist", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to update allowlist");
      toast.success(enabled ? "Office IP allowlist enabled" : "Office IP allowlist disabled");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update allowlist");
    }
  }

  async function handleAddCidr(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/security/ip-allowlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, cidr }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to add CIDR");
      toast.success(`Added ${data.cidr}`);
      setLabel("");
      setCidr("");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add CIDR");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleEntry(id: string, isActive: boolean) {
    try {
      const res = await fetch(`/api/security/ip-allowlist/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to update entry");
      toast.success(isActive ? "CIDR activated" : "CIDR paused");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update entry");
    }
  }

  async function handleDeleteEntry(id: string) {
    try {
      const res = await fetch(`/api/security/ip-allowlist/${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to remove entry");
      toast.success("Removed IP allowlist entry");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove entry");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {ipAllowlist && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <Shield className="text-primary h-4 w-4" />
                <CardTitle className="text-base">Office IP Allowlist</CardTitle>
                <Badge variant={ipAllowlist.enabled ? "default" : "secondary"}>
                  {ipAllowlist.enabled ? "Enforced" : "Disabled"}
                </Badge>
              </div>
              <CardDescription>
                Restrict sign-ins to approved office IPv4/IPv6 CIDR ranges. Accounts with bypass
                enabled can still sign in remotely.
              </CardDescription>
            </div>
            {canManageSecurity && (
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">
                  {ipAllowlist.enabled ? "Enforced" : "Off"}
                </span>
                <Switch
                  checked={ipAllowlist.enabled}
                  aria-label="Toggle Office IP Allowlist"
                  onCheckedChange={(checked) => setPendingAllowlistToggle(checked)}
                />
              </div>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {canManageSecurity && (
              <form onSubmit={handleAddCidr} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Input
                  placeholder="Office / VPN label (e.g. HQ Fiber)"
                  aria-label="Office or VPN label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  required
                />
                <Input
                  placeholder="IP or CIDR (e.g. 203.0.113.0/24)"
                  aria-label="IP address or CIDR range"
                  value={cidr}
                  onChange={(e) => setCidr(e.target.value)}
                  required
                />
                <Button type="submit" disabled={submitting}>
                  <Plus data-icon="inline-start" aria-hidden="true" />
                  {submitting ? "Adding..." : "Add CIDR"}
                </Button>
              </form>
            )}

            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Label</TableHead>
                    <TableHead>CIDR</TableHead>
                    <TableHead>Status</TableHead>
                    {canManageSecurity && <TableHead className="text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ipAllowlist.entries.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={canManageSecurity ? 4 : 3} className="py-6">
                        <Empty>
                          <EmptyHeader>
                            <EmptyTitle>No CIDR ranges configured yet.</EmptyTitle>
                          </EmptyHeader>
                        </Empty>
                      </TableCell>
                    </TableRow>
                  ) : (
                    ipAllowlist.entries.map((entry) => (
                      <TableRow key={entry.id}>
                        <TableCell className="font-medium">{entry.label}</TableCell>
                        <TableCell className="font-mono text-xs">{entry.cidr}</TableCell>
                        <TableCell>
                          <Badge variant={entry.isActive ? "outline" : "secondary"}>
                            {entry.isActive ? "Active" : "Paused"}
                          </Badge>
                        </TableCell>
                        {canManageSecurity && (
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-2">
                              <Switch
                                checked={entry.isActive}
                                aria-label={`Toggle ${entry.label} (${entry.cidr})`}
                                onCheckedChange={(checked) => handleToggleEntry(entry.id, checked)}
                              />
                              <ConfirmButton
                                variant="ghost"
                                size="icon"
                                aria-label={`Delete CIDR ${entry.label}`}
                                title={`Remove "${entry.label}" (${entry.cidr})?`}
                                description="Staff signing in from this IP range will be blocked if the allowlist is enforced."
                                confirm="Remove"
                                onConfirm={() => handleDeleteEntry(entry.id)}
                              >
                                <Trash2 className="text-destructive h-4 w-4" aria-hidden="true" />
                              </ConfirmButton>
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {canReadAudit && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base">Security Audit Log</CardTitle>
              <CardDescription>
                Append-only record of sign-ins, IP blocks, role edits, and staff lifecycle events.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Select value={eventFilter} onValueChange={setEventFilter}>
                <SelectTrigger className="w-52" aria-label="Filter security audit events">
                  <SelectValue placeholder="All events" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="all">All events</SelectItem>
                    {eventTypes.map((ev) => (
                      <SelectItem key={ev} value={ev}>
                        {ev}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="icon"
                aria-label="Refresh security audit logs"
                onClick={() => onRefresh()}
                title="Refresh logs"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Time</TableHead>
                    <TableHead>Event</TableHead>
                    <TableHead>Actor</TableHead>
                    <TableHead>IP Address</TableHead>
                    <TableHead>Summary</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredLogs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="py-8">
                        <Empty>
                          <EmptyHeader>
                            <EmptyTitle>No audit events recorded yet.</EmptyTitle>
                          </EmptyHeader>
                        </Empty>
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredLogs.map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className="text-muted-foreground whitespace-nowrap text-xs">
                          {formatDateTime(log.createdAt, timeZone)}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={log.event.includes("blocked") ? "destructive" : "secondary"}
                            className="font-mono text-[11px]"
                          >
                            {log.event}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm">
                          {log.actorName ?? log.actorEmail ?? "System"}
                        </TableCell>
                        <TableCell className="text-muted-foreground font-mono text-xs">
                          {log.ipAddress ?? "—"}
                        </TableCell>
                        <TableCell className="text-sm">{log.summary}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <AlertDialog
        open={pendingAllowlistToggle !== null}
        onOpenChange={(open) => !open && setPendingAllowlistToggle(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingAllowlistToggle ? "Enforce Office IP Allowlist?" : "Disable Office IP Allowlist?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingAllowlistToggle ? (
                <>
                  Only staff signing in from active CIDR ranges (or accounts with bypass enabled) will be
                  allowed.{" "}
                  {detectedIp
                    ? `Your current detected IP is ${detectedIp} — make sure it is covered before enforcing.`
                    : "Verify your current IP/VPN range is in the allowlist before enforcing."}
                </>
              ) : (
                "Staff will be able to sign in from any IP address."
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant={pendingAllowlistToggle ? "default" : "destructive"}
              onClick={() => {
                if (pendingAllowlistToggle !== null) {
                  void handleToggleAllowlist(pendingAllowlistToggle);
                }
                setPendingAllowlistToggle(null);
              }}
            >
              {pendingAllowlistToggle ? "Enforce Allowlist" : "Disable Allowlist"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
