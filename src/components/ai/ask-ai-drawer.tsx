"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AuditCitation } from "@/lib/comment-sources";

import { ClientAuditChat } from "./client-audit-chat";
import {
  type AskAiDrawerRequest,
  citationHref,
} from "./use-client-audit-chat";

export { type AskAiDrawerRequest, citationHref };

type AskAiDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientId: string;
  projectId?: string | null;
  clientName?: string;
  bookTitle?: string;
  timeZone?: string;
  projects?: { id: string; bookTitle: string }[];
  findings?: { title: string; investigatePrompt: string }[];
  initialRequest?: AskAiDrawerRequest | null;
  onNavigateCitation?: (citation: AuditCitation) => void;
};

export function AskAiDrawer({
  open,
  onOpenChange,
  clientId,
  projectId = null,
  clientName,
  bookTitle,
  timeZone,
  projects = [],
  findings = [],
  initialRequest = null,
  onNavigateCitation,
}: AskAiDrawerProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[85vh] max-h-[840px] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="border-b py-4 pl-5 pr-10">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Sparkles className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="font-heading text-base">
                Ask AI
              </DialogTitle>
              <DialogDescription className="truncate text-xs">
                {bookTitle
                  ? `Read-only answers about ${clientName ?? "client"} · ${bookTitle}`
                  : clientName
                    ? `Read-only answers about ${clientName}`
                    : "Read-only answers from the client's records."}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <ClientAuditChat
          clientId={clientId}
          projectId={projectId}
          clientName={clientName}
          bookTitle={bookTitle}
          timeZone={timeZone}
          projects={projects}
          findings={findings}
          initialRequest={initialRequest}
          enabled={open}
          variant="modal"
          onNavigateCitation={onNavigateCitation}
          onCloseModal={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

export function AskAiButton({
  clientId,
  projectId = null,
  clientName,
  bookTitle,
  timeZone,
  label = "Ask AI",
}: {
  clientId: string;
  projectId?: string | null;
  clientName?: string;
  bookTitle?: string;
  timeZone?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-1.5"
        onClick={() => setOpen(true)}
      >
        <Sparkles data-icon="inline-start" className="text-primary" aria-hidden="true" />
        <span>{label}</span>
      </Button>
      <AskAiDrawer
        open={open}
        onOpenChange={setOpen}
        clientId={clientId}
        projectId={projectId}
        clientName={clientName}
        bookTitle={bookTitle}
        timeZone={timeZone}
      />
    </>
  );
}
