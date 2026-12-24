"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Bot,
  Cable,
  Check,
  CheckCheck,
  CreditCard,
  MailWarning,
  MessageSquare,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { GuardedLink } from "@/components/layout/guarded-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/utils";

export type NotificationKind =
  | "mention"
  | "task_assigned"
  | "pm_handoff"
  | "payment_approval"
  | "ai_escalation"
  | "ai_proposal"
  | "mailbox_error"
  | "erp_update";

export type NotificationItem = {
  id: string;
  recipientId: string;
  actorId: string | null;
  actorType: "staff" | "ai" | "system";
  kind: NotificationKind;
  title: string;
  body: string | null;
  href: string;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
};

export type NotificationsPayload = {
  items: NotificationItem[];
  unreadCount: number;
};

export const NOTIFICATION_KIND_META: Record<
  NotificationKind,
  { label: string; icon: typeof Bell; toneClass: string }
> = {
  mention: { label: "Mention", icon: MessageSquare, toneClass: "bg-ours-surface text-ours" },
  task_assigned: { label: "Task", icon: UserCheck, toneClass: "bg-idle-surface text-idle" },
  pm_handoff: { label: "Handoff", icon: Check, toneClass: "bg-theirs-surface text-theirs" },
  payment_approval: { label: "Approval", icon: CreditCard, toneClass: "bg-theirs-surface text-theirs" },
  ai_escalation: { label: "AI Escalation", icon: Bot, toneClass: "bg-alert-surface text-destructive" },
  ai_proposal: { label: "AI Proposal", icon: Sparkles, toneClass: "bg-accent text-accent-foreground" },
  mailbox_error: { label: "Mailbox", icon: MailWarning, toneClass: "bg-alert-surface text-destructive" },
  erp_update: { label: "ERP", icon: Cable, toneClass: "bg-idle-surface text-idle" },
};

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);

  const { data, isPending, error, refetch } = useQuery<NotificationsPayload>({
    queryKey: ["notifications"],
    queryFn: () => api<NotificationsPayload>("/notifications?limit=10"),
    staleTime: 30_000,
  });

  useEffect(() => {
    let source: EventSource | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      source = new EventSource("/api/notifications/stream");

      source.addEventListener("init", (event) => {
        try {
          const payload = JSON.parse((event as MessageEvent).data) as { unreadCount?: number };
          if (typeof payload.unreadCount === "number") {
            queryClient.setQueryData<NotificationsPayload>(["notifications"], (prev) =>
              prev ? { ...prev, unreadCount: payload.unreadCount! } : prev,
            );
          }
        } catch {
          // Ignore malformed SSE payload
        }
      });

      source.addEventListener("notification", () => {
        void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      });

      source.onerror = () => {
        // EventSource automatically reconnects.
      };
    };

    connect();

    return () => {
      closed = true;
      if (source) {
        source.close();
        source = null;
      }
    };
  }, [queryClient]);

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

  const items = data?.items ?? [];
  const unreadCount = data?.unreadCount ?? 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"}
          className="relative"
        >
          <Bell aria-hidden="true" />
          {unreadCount > 0 ? (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-1rem))] p-0">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="font-heading text-sm font-semibold">Notifications</span>
            {unreadCount > 0 ? (
              <Badge variant="secondary" className="tabular-nums">
                {unreadCount} unread
              </Badge>
            ) : null}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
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
        </div>
        <Separator />
        {isPending ? (
          <div className="flex flex-col gap-3 p-4">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
            <p className="text-sm font-medium text-destructive">Could not load notifications</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-8 text-center">
            <Bell className="size-5 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-medium">You are all caught up</p>
            <p className="text-xs text-muted-foreground">
              New mentions, approvals, and AI alerts will appear here.
            </p>
          </div>
        ) : (
          <ScrollArea className="max-h-80 overscroll-contain">
            <div className="flex flex-col divide-y">
              {items.map((item) => {
                const meta = NOTIFICATION_KIND_META[item.kind];
                const Icon = meta.icon;
                const isUnread = !item.readAt;
                const markingThis = markReadMutation.isPending && markReadMutation.variables === item.id;
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "flex items-start gap-2.5 px-4 py-3 transition-colors hover:bg-muted/50",
                      isUnread && "bg-accent/35",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md",
                        meta.toneClass,
                      )}
                      aria-hidden="true"
                    >
                      <Icon className="size-3.5" />
                    </span>
                    <GuardedLink
                      href={item.href}
                      onNavigate={() => {
                        if (isUnread) markReadMutation.mutate(item.id);
                        setOpen(false);
                      }}
                      className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        {isUnread ? (
                          <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                        ) : null}
                        <span className="truncate text-sm font-medium">{item.title}</span>
                      </div>
                      {item.body ? (
                        <span className="line-clamp-2 text-xs text-muted-foreground">{item.body}</span>
                      ) : null}
                      <span className="text-[11px] text-muted-foreground tabular-nums" suppressHydrationWarning>
                        {formatDateTime(item.createdAt, timeZone)}
                      </span>
                    </GuardedLink>
                    {isUnread ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-7 shrink-0"
                        disabled={markingThis}
                        aria-label={`Mark "${item.title}" as read`}
                        onClick={() => markReadMutation.mutate(item.id)}
                      >
                        {markingThis ? <Spinner /> : <Check aria-hidden="true" />}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        )}
        <Separator />
        <div className="flex items-center justify-center p-2">
          <Button asChild variant="ghost" size="sm" className="w-full text-xs">
            <GuardedLink href="/notifications" onNavigate={() => setOpen(false)}>
              View all notifications
            </GuardedLink>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
