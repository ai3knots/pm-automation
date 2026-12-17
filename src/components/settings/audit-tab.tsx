"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import type { SecurityAuditLogItem } from "@/components/settings/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

export function AuditTab({ timeZone }: { timeZone: string }) {
  const [eventFilter, setEventFilter] = useState("");
  const [debouncedFilter, setDebouncedFilter] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedFilter(eventFilter.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [eventFilter]);

  const { data: logs = [], isLoading } = useQuery<SecurityAuditLogItem[]>({
    queryKey: ["settings", "audit-logs", debouncedFilter],
    queryFn: () =>
      api<SecurityAuditLogItem[]>(
        debouncedFilter
          ? `/security/audit-logs?limit=100&event=${encodeURIComponent(debouncedFilter)}`
          : "/security/audit-logs?limit=100",
      ),
  });

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <CardTitle className="font-heading text-lg">Login Audit &amp; Sessions</CardTitle>
          <CardDescription>
            Immutable security audit log of sign-ins, role changes, password resets, and session revocations.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Input
            value={eventFilter}
            onChange={(e) => setEventFilter(e.target.value)}
            placeholder="Filter by event…"
            aria-label="Filter audit logs by event"
            className="w-48"
          />
          <Button asChild variant="outline">
            <Link href="/staff?tab=security">
              <span>IP Allowlist &amp; Sessions</span>
              <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center justify-center py-10">
            <Spinner />
          </div>
        ) : logs.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShieldCheck className="size-4" />
              </EmptyMedia>
              <EmptyTitle>No audit entries found</EmptyTitle>
              <EmptyDescription>Security events will be recorded here as staff sign in and update settings.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>IP Address</TableHead>
                <TableHead>User Agent</TableHead>
                <TableHead>Timestamp</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {logs.map((log) => (
                <TableRow key={log.id}>
                  <TableCell>
                    <div className="flex flex-col gap-0.5">
                      <Badge variant="outline" className="w-fit font-mono text-xs">
                        {log.event}
                      </Badge>
                      {log.summary ? <span className="text-xs text-muted-foreground">{log.summary}</span> : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="text-sm font-medium">{log.actorName ?? "System"}</span>
                      {log.actorEmail ? (
                        <span className="text-xs text-muted-foreground">{log.actorEmail}</span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs tabular-nums">{log.ipAddress ?? "—"}</TableCell>
                  <TableCell className="max-w-64 truncate text-xs text-muted-foreground" title={log.userAgent ?? ""}>
                    {log.userAgent ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(log.createdAt, timeZone)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
