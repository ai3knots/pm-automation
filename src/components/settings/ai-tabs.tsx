"use client";

import { useQuery } from "@tanstack/react-query";
import { PhoneOff } from "lucide-react";

import { AutopilotPanel } from "@/components/agent/autopilot-panel";
import { CallList, EventList } from "@/components/agent/call-list";
import { FlowSwitches } from "@/components/agent/flow-switches";
import { HarnessRunsPanel } from "@/components/agent/harness-runs-panel";
import { KnowledgePanel } from "@/components/agent/knowledge-panel";
import { QuestionHelpPanel } from "@/components/agent/question-help-panel";
import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { Section } from "@/components/layout/section";
import { Skeleton } from "@/components/ui/skeleton";
import type { AgentConsoleDto } from "@/lib/agent";
import { api } from "@/lib/api";

const useAgentConsole = () =>
  useQuery({
    queryKey: ["agent", "console"],
    queryFn: () => api<AgentConsoleDto>("/agent-console"),
    // Calls happen elsewhere, so look again now and then.
    refetchInterval: 20_000,
  });

/** What the AI and June may do. */
export function AiControlsTab({ isAdmin, timeZone }: { isAdmin: boolean; timeZone: string }) {
  const { data, error } = useAgentConsole();
  if (!data) return error ? <FormError error={error} /> : <Skeleton className="h-64" />;
  return (
    <div className="flex flex-col gap-6">
      <FormError error={error} />
      <Section title="What the AI may do on its own">
        <AutopilotPanel autopilot={data.autopilot} isAdmin={isAdmin} timeZone={timeZone} />
      </Section>
      <Section title="June’s calls">
        <FlowSwitches serverEnabled={data.serverEnabled} flows={data.flows} isAdmin={isAdmin} timeZone={timeZone} />
      </Section>
    </div>
  );
}

/** What June and the AI may say. */
export function AiKnowledgeTab({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="flex flex-col gap-6">
      <Section title="What June says about each question">
        <QuestionHelpPanel isAdmin={isAdmin} />
      </Section>
      <Section title="What June and the AI say about how we work">
        <KnowledgePanel isAdmin={isAdmin} />
      </Section>
    </div>
  );
}

/** What they did: calls, and every run of the AI. */
export function AiLogsTab({ timeZone }: { timeZone: string }) {
  const { data, error } = useAgentConsole();
  return (
    <div className="flex flex-col gap-6">
      <FormError error={error} />
      <Section title="Recent calls">
        {!data ? (
          <Skeleton className="h-32" />
        ) : data.sessions.length === 0 ? (
          <EmptyState icon={PhoneOff} title="No calls yet." />
        ) : (
          <CallList sessions={data.sessions} timeZone={timeZone} />
        )}
        {data && data.other.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">
              Switch changes and refused callers ({data.other.length})
            </summary>
            <div className="mt-2">
              <EventList events={data.other} timeZone={timeZone} />
            </div>
          </details>
        )}
      </Section>
      <Section title="AI runs">
        <HarnessRunsPanel timeZone={timeZone} />
      </Section>
    </div>
  );
}
