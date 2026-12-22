"use client";

import { Sparkles } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { ClientAuditChat } from "./client-audit-chat";

/** The same chat, in a dialog over a book's page. */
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
  const about = bookTitle ?? clientName;

  return (
    <>
      <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen(true)}>
        <Sparkles data-icon="inline-start" className="text-primary" aria-hidden="true" />
        <span>{label}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex h-[85vh] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
          <DialogHeader className="border-b py-3 pr-10 pl-5">
            <DialogTitle className="font-heading text-base">Ask AI</DialogTitle>
            <DialogDescription className="truncate text-xs">
              {about ? `About ${about}` : "From the client's records"}
            </DialogDescription>
          </DialogHeader>
          <ClientAuditChat
            clientId={clientId}
            projectId={projectId}
            clientName={clientName}
            bookTitle={bookTitle}
            timeZone={timeZone}
            onLeave={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
