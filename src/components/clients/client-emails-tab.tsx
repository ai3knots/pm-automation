"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  Mail,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";

import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/utils";

export type LeadEmailItem = {
  id: string;
  projectId: string | null;
  mailAccountId: string | null;
  mailAccountAddress: string | null;
  state: string;
  address: string;
  subject: string;
  body: string | null;
  heldBack: string | null;
  senderVerified: boolean | null;
  automatic: boolean;
  occurredAt: string;
};

function EmailRowCard({
  email,
  timeZone,
  highlighted = false,
}: {
  email: LeadEmailItem;
  timeZone: string;
  highlighted?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const isInbound = email.state === "received";
  const isOutbound = email.state === "sent";

  useEffect(() => {
    if (highlighted) {
      document.getElementById(`email-${email.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlighted, email.id]);

  return (
    <article
      id={`email-${email.id}`}
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-card p-4 transition-colors",
        highlighted && "ring-2 ring-primary",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="secondary"
              className={cn(
                "gap-1",
                isInbound && "bg-theirs-surface text-theirs",
                isOutbound && "bg-ours-surface text-ours",
              )}
            >
              {isInbound ? (
                <ArrowDownLeft className="size-3" aria-hidden="true" />
              ) : isOutbound ? (
                <ArrowUpRight className="size-3" aria-hidden="true" />
              ) : (
                <Mail className="size-3" aria-hidden="true" />
              )}
              <span>{isInbound ? "Inbound" : isOutbound ? "Outbound" : email.state}</span>
            </Badge>

            {email.senderVerified === true && (
              <Badge variant="secondary" className="gap-1 bg-done-surface text-done">
                <ShieldCheck className="size-3" aria-hidden="true" />
                <span>Verified sender</span>
              </Badge>
            )}
            {email.senderVerified === false && (
              <Badge variant="secondary" className="gap-1 bg-alert-surface text-destructive">
                <ShieldAlert className="size-3" aria-hidden="true" />
                <span>Unverified sender</span>
              </Badge>
            )}

            {email.heldBack && (
              <Badge variant="destructive" className="gap-1">
                <span>Held: {email.heldBack}</span>
              </Badge>
            )}

            {email.automatic && (
              <Badge variant="outline" className="text-xs font-normal">
                Auto
              </Badge>
            )}
          </div>

          <h3 className="text-sm font-medium text-foreground wrap-anywhere">
            {email.subject || "(No subject)"}
          </h3>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>
              {isInbound ? "From" : "To"}: <span className="text-foreground">{email.address}</span>
            </span>
            {email.mailAccountAddress && (
              <span>
                Mailbox: <span className="text-foreground">{email.mailAccountAddress}</span>
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <time
            dateTime={email.occurredAt}
            className="text-xs tabular-nums text-muted-foreground"
          >
            {formatDateTime(email.occurredAt, timeZone)}
          </time>
          {email.body && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-label={expanded ? "Collapse email body" : "Expand email body"}
            >
              <span>{expanded ? "Hide" : "Read"}</span>
              <ChevronDown
                className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
                aria-hidden="true"
              />
            </Button>
          )}
        </div>
      </div>

      {expanded && email.body && (
        <div className="mt-1 rounded-lg border bg-muted/30 p-3 text-sm whitespace-pre-wrap leading-relaxed text-foreground">
          {email.body}
        </div>
      )}
    </article>
  );
}

export function ClientEmailsTab({
  clientId,
  initialEmails,
  timeZone = "UTC",
  highlightId = null,
}: {
  clientId: string;
  initialEmails?: LeadEmailItem[];
  timeZone?: string;
  highlightId?: string | null;
}) {
  const emailsQuery = useQuery({
    queryKey: ["leads", clientId, "emails"],
    queryFn: () => api<LeadEmailItem[]>(`/leads/${clientId}/emails`),
    ...(initialEmails ? { initialData: initialEmails } : {}),
  });

  if (emailsQuery.isLoading) {
    return (
      <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
        <Spinner className="mr-2" />
        Loading email timeline…
      </div>
    );
  }

  if (emailsQuery.error) {
    return <FormError error={emailsQuery.error} />;
  }

  const items = emailsQuery.data ?? [];

  if (items.length === 0) {
    return (
      <EmptyState
        icon={Mail}
        title="No emails recorded yet."
        description="Inbound and outbound messages across all connected mailboxes for this lead will appear here."
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {items.map((email) => (
        <EmailRowCard
          key={email.id}
          email={email}
          timeZone={timeZone}
          highlighted={highlightId === `email-${email.id}`}
        />
      ))}
    </div>
  );
}
