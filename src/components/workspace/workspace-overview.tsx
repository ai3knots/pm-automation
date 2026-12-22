"use client";

import { PanelRight } from "lucide-react";

import { FormError } from "@/components/form-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { WorkspaceDto } from "@/lib/workspace";

import { useWorkspace } from "./use-workspace";
import { WorkspacePanel } from "./workspace-panel";

/** One button beside the chat. It opens what waits for the PM, the agent's plan and what has happened. */
export function WorkspaceOverview({
  clientId,
  initial,
  timeZone,
}: {
  clientId: string;
  initial: WorkspaceDto;
  timeZone: string;
}) {
  const { data = initial, error } = useWorkspace(clientId, initial);
  const waiting =
    data.proposals.length + data.heldCalls.length + data.unfiled.length + data.agent.questions.length;

  return (
    <Sheet>
      {!data.agent.on && <Badge variant="outline">Agent off</Badge>}
      <SheetTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <PanelRight data-icon="inline-start" aria-hidden="true" />
          Overview
          {waiting > 0 && (
            <Badge className="tabular-nums" aria-label={`${waiting} waiting for you`}>
              {waiting}
            </Badge>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader className="border-b">
          <SheetTitle>Overview</SheetTitle>
          <SheetDescription>What waits for you, the plan and recent activity.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4">
          <FormError error={error} />
          <WorkspacePanel clientId={clientId} data={data} timeZone={timeZone} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
