"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Bell, Check, CheckCheck } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { toast } from "sonner";

import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { GuardedLink } from "@/components/layout/guarded-link";
import { PageHeader } from "@/components/layout/page-header";
import {
  NOTIFICATION_KIND_META,
  type NotificationItem,
  type NotificationsPayload,
} from "@/components/notifications/notification-bell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/utils";

type FilterTab = "all" | "unread" | "mentions" | "tasks" | "approvals" | "alerts";

const VALID_TABS = new Set<string>(["all", "unread", "mentions", "tasks", "approvals", "alerts"]);

function matchesFilter(n: NotificationItem, tab: FilterTab): boolean {
  switch (tab) {
    case "unread":
      return !n.readAt;
    case "mentions":
      return n.kind === "mention";
    case "tasks":
      return n.kind === "task_assigned";
    case "approvals":
      return n.kind === "payment_approval" || n.kind === "pm_handoff" || n.kind === "ai_proposal";
    case "alerts":
      return n.kind === "ai_escalation" || n.kind === "mailbox_error";
    default:
      return true;
  }
}

export function NotificationsView({ initialData }: { initialData: NotificationsPayload }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get("tab");
  const filter: FilterTab = rawTab && VALID_TABS.has(rawTab) ? (rawTab as FilterTab) : "all";
  const queryClient = useQueryClient();
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);

  const { data, error } = useQuery<NotificationsPayload>({
    queryKey: ["notifications", "archive"],
    queryFn: () => api<NotificationsPayload>("/notifications?limit=100"),
    initialData,
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => api<NotificationItem>(`/notifications/${id}/read`, { method: "POST", body: {} }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const markAllMutation = useMutation({
    mutationFn: () => api<{ updatedCount: number }>("/notifications/read-all", { method: "POST", body: {} }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      toast.success("All notifications marked as read");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const counts = useMemo(
    () => ({
      all: items.length,
      unread: items.filter((n) => matchesFilter(n, "unread")).length,
      mentions: items.filter((n) => matchesFilter(n, "mentions")).length,
      tasks: items.filter((n) => matchesFilter(n, "tasks")).length,
      approvals: items.filter((n) => matchesFilter(n, "approvals")).length,
      alerts: items.filter((n) => matchesFilter(n, "alerts")).length,
    }),
    [items],
  );

  const filtered = useMemo(() => items.filter((n) => matchesFilter(n, filter)), [items, filter]);
  const unreadCount = data?.unreadCount ?? 0;

  const setTab = (next: string) => {
    if (!VALID_TABS.has(next)) return;
    router.replace(next === "all" ? "/notifications" : `/notifications?tab=${next}`, { scroll: false });
  };

  const tabs: { id: FilterTab; label: string; count: number }[] = [
    { id: "all", label: "All", count: counts.all },
    { id: "unread", label: "Unread", count: counts.unread },
    { id: "mentions", label: "Mentions", count: counts.mentions },
    { id: "tasks", label: "Tasks", count: counts.tasks },
    { id: "approvals", label: "Approvals", count: counts.approvals },
    { id: "alerts", label: "Alerts", count: counts.alerts },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Notifications"
        description="Mentions, task assignments, payment approvals, handoffs, and system alerts across your desk."
        badges={
          unreadCount > 0 ? (
            <Badge variant="secondary" className="tabular-nums">
              {unreadCount} unread
            </Badge>
          ) : undefined
        }
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={unreadCount === 0 || markAllMutation.isPending}
            onClick={() => markAllMutation.mutate()}
          >
            {markAllMutation.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <CheckCheck data-icon="inline-start" aria-hidden="true" />
            )}
            <span>Mark all read</span>
          </Button>
        }
      />

      <FormError error={error} />

      <Tabs value={filter} onValueChange={setTab}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start gap-1 p-1">
          {tabs.map((tab) => (
            <TabsTrigger key={tab.id} value={tab.id} className="gap-1.5">
              <span>{tab.label}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{tab.count}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="No notifications here"
          description={
            filter === "all"
              ? "You have no notifications yet. Activity from your team and AI agents will appear here."
              : `No ${filter} notifications match this filter right now.`
          }
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="flex flex-col divide-y">
              {filtered.map((item) => {
                const meta = NOTIFICATION_KIND_META[item.kind];
                const Icon = meta.icon;
                const isUnread = !item.readAt;
                const markingThis = markReadMutation.isPending && markReadMutation.variables === item.id;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "flex flex-col gap-3 px-5 py-4 [content-visibility:auto] [contain-intrinsic-size:auto_76px] sm:flex-row sm:items-center sm:justify-between",
                      isUnread && "bg-accent/30",
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={cn(
                          "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md",
                          meta.toneClass,
                        )}
                        aria-hidden="true"
                      >
                        <Icon className="size-4" />
                      </span>
                      <div className="flex min-w-0 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {isUnread ? (
                            <>
                              <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                              <span className="sr-only">Unread</span>
                            </>
                          ) : null}
                          <GuardedLink
                            href={item.href}
                            onNavigate={() => {
                              if (isUnread) markReadMutation.mutate(item.id);
                            }}
                            className="text-sm font-semibold hover:underline"
                          >
                            {item.title}
                          </GuardedLink>
                          <Badge variant="outline" className="text-[11px]">
                            {meta.label}
                          </Badge>
                        </div>
                        {item.body ? <p className="text-sm text-muted-foreground">{item.body}</p> : null}
                        <span className="text-xs text-muted-foreground tabular-nums" suppressHydrationWarning>
                          {formatDateTime(item.createdAt, timeZone)}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
                      {isUnread ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={markingThis}
                          onClick={() => markReadMutation.mutate(item.id)}
                        >
                          {markingThis ? (
                            <Spinner data-icon="inline-start" />
                          ) : (
                            <Check data-icon="inline-start" aria-hidden="true" />
                          )}
                          <span>Mark read</span>
                        </Button>
                      ) : null}
                      <Button asChild variant="outline" size="sm">
                        <GuardedLink
                          href={item.href}
                          onNavigate={() => {
                            if (isUnread) markReadMutation.mutate(item.id);
                          }}
                        >
                          <span>Open</span>
                          <ArrowRight data-icon="inline-end" aria-hidden="true" />
                        </GuardedLink>
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
