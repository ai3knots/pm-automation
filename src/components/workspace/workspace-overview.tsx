"use client";

import { PanelRight } from "lucide-react";

import { FormError } from "@/components/form-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { WorkspaceDto } from "@/lib/workspace";

import { useWorkspace } from "./use-workspace";
import { WorkspacePanel } from "./workspace-panel";

/** The panel's place on a screen too narrow to keep it beside the chat. */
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

  return (
    <Sheet>
      {!data.agent.on && <Badge variant="outline">Agent off</Badge>}
      <SheetTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="xl:hidden">
          <PanelRight data-icon="inline-start" aria-hidden="true" />
          Plan
        </Button>
      </SheetTrigger>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader className="border-b">
          <SheetTitle>Plan</SheetTitle>
          <SheetDescription>Where things stand, what is next and what the agent knows.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4">
          <FormError error={error} />
          <WorkspacePanel clientId={clientId} data={data} timeZone={timeZone} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
