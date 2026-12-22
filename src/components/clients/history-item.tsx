"use client";

import { Bot, ChevronDown, FolderKanban, Mail, type LucideIcon, Phone, StickyNote } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { FormError } from "@/components/form-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAgentAction } from "@/components/workspace/use-workspace";
import type { HistoryItem, HistoryKind } from "@/lib/client-history";
import { formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/utils";

const ICONS: Record<HistoryKind, LucideIcon> = {
  email: Mail,
  call: Phone,
  note: StickyNote,
  work: FolderKanban,
  agent: Bot,
};

/** Longer than this is folded until someone opens it. */
const FOLD_AT = 220;

function headline({ email, title }: HistoryItem) {
  if (!email) return title;
  if (email.inbound) return `From the client: ${title}`;
  return email.state === "sent" ? `To the client: ${title}` : `Email ${email.state}: ${title}`;
}

/** One thing that happened. `brief` leaves out the wording, for a short list. */
export function HistoryRow({
  clientId,
  item,
  bookTitle,
  timeZone,
  canUndo,
  brief = false,
  highlighted = false,
}: {
  clientId: string;
  item: HistoryItem;
  bookTitle?: string;
  timeZone: string;
  canUndo: boolean;
  brief?: boolean;
  highlighted?: boolean;
}) {
  const Icon = ICONS[item.kind];
  const undo = useAgentAction(clientId);
  const row = useRef<HTMLLIElement>(null);
  const folds = !!item.body && (item.kind === "email" || item.body.length > FOLD_AT);
  const [open, setOpen] = useState(highlighted);
  const { email, action } = item;

  useEffect(() => {
    if (highlighted) row.current?.scrollIntoView({ block: "center" });
  }, [highlighted]);

  return (
    <li ref={row} className={cn("flex items-start gap-3", brief ? "py-2" : "py-3", highlighted && "rounded-lg bg-accent/50 px-3")}>
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <p className="wrap-anywhere">
          {item.href ? (
            <Link href={item.href} className="font-medium hover:underline">
              {headline(item)}
            </Link>
          ) : (
            <span className="font-medium">{headline(item)}</span>
          )}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>
            {[formatDateTime(item.at, timeZone), item.by, bookTitle].filter(Boolean).join(", ")}
          </span>
          {!brief && email && <span className="wrap-anywhere">{email.address}</span>}
          {email?.inbound && email.senderVerified === false && <Badge variant="destructive">Sender not verified</Badge>}
          {email?.heldBack && <Badge variant="destructive">Held: {email.heldBack}</Badge>}
          {action?.undone && <Badge variant="outline">Undone</Badge>}
        </p>
        {!brief && item.body && (!folds || open || item.kind !== "email") && (
          <p className={cn("whitespace-pre-wrap wrap-anywhere", folds && !open && "line-clamp-3")}>{item.body}</p>
        )}
        {!brief && folds && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="-ml-2.5 self-start"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Read"}: ${headline(item)}`}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide" : "Read"}
            <ChevronDown data-icon="inline-end" className={cn(open && "rotate-180")} aria-hidden="true" />
          </Button>
        )}
        <FormError error={undo.error} />
      </div>
      {action?.undoable && canUndo && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={`Undo: ${item.title}`}
          disabled={undo.isPending}
          onClick={() => undo.mutate({ path: `/ai-autopilot/actions/${action.id}/undo` })}
        >
          {undo.isPending && <Spinner data-icon="inline-start" aria-hidden="true" />}
          Undo
        </Button>
      )}
    </li>
  );
}
