"use client";

import { useQuery } from "@tanstack/react-query";
import { CircleCheck, PhoneOff } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type AgentInboxDto, FLOW_LABELS, type ProposalDto } from "@/lib/agent";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";

import { AutopilotPanel } from "./autopilot-panel";
import { BulkDecide } from "./bulk-decide";
import { CallDetail, CallList, EventList } from "./call-list";
import { FlowSwitches } from "./flow-switches";
import { HarnessRunsPanel } from "./harness-runs-panel";
import { KnowledgePanel } from "./knowledge-panel";
import { ProposalCard } from "./proposal-card";
import { QuestionHelpPanel } from "./question-help-panel";
import { UnmatchedEmail } from "./unmatched-email";

type Group = { key: string; from: string; proposals: ProposalDto[] };

/** Suggestions from one call together, and the CRM's own together, in the order they came. */
function groupBySession(proposals: ProposalDto[], timeZone: string): Group[] {
  const groups = new Map<string, Group>();
  for (const proposal of proposals) {
    const key = proposal.sessionId ?? "crm";
    const group = groups.get(key) ?? {
      key,
      from: proposal.sessionId
        ? `from the ${proposal.flow ? FLOW_LABELS[proposal.flow].toLowerCase() : "call"} about ${proposal.bookTitle}, ${formatDateTime(proposal.createdAt, timeZone)}`
        : "from the CRM",
      proposals: [],
    };
    group.proposals.push(proposal);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export type AgentInboxTab = "queue" | "calls" | "autopilot" | "knowledge" | "traces";

function SessionViewer({ timeZone }: { timeZone: string }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const sessionId = searchParams.get("session");
  if (!sessionId) return null;

  const close = () => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete("session");
    const qs = next.toString();
    router.replace(qs ? `/agent-inbox?${qs}` : "/agent-inbox", { scroll: false });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-2xl"
        aria-describedby={undefined}
      >
        <DialogHeader className="pr-8">
          <DialogTitle>Call transcript &amp; details</DialogTitle>
        </DialogHeader>
        <CallDetail id={sessionId} timeZone={timeZone} />
      </DialogContent>
    </Dialog>
  );
}

export function AgentInbox({
  initialInbox,
  initialTab = "queue",
  isAdmin,
  managesAccounts,
}: {
  initialInbox: AgentInboxDto;
  initialTab?: AgentInboxTab;
  isAdmin: boolean;
  /** Account management places email that came in unmatched. */
  managesAccounts: boolean;
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const tabParam = searchParams.get("tab") as AgentInboxTab | null;
  const activeTab: AgentInboxTab =
    tabParam && ["queue", "calls", "autopilot", "knowledge", "traces"].includes(tabParam)
      ? tabParam
      : initialTab;

  const handleTabChange = (value: string) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("tab", value);
    router.replace(`/agent-inbox?${next.toString()}`, { scroll: false });
  };

  const inbox = useQuery({
    queryKey: ["agent", "inbox"],
    queryFn: () => api<AgentInboxDto>("/agent-inbox"),
    initialData: initialInbox,
    // Calls happen elsewhere, so look again now and then.
    refetchInterval: 20_000,
  });
  const { serverEnabled, flows, proposals, sessions, other, timeZone, autopilot } = inbox.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Agent inbox"
        description="What voice agents have done, and what they are waiting for a person to decide."
      />
      <Suspense fallback={null}>
        <SessionViewer timeZone={timeZone} />
      </Suspense>
      <FormError error={inbox.error} />
      <Tabs value={activeTab} onValueChange={handleTabChange} className="flex flex-col gap-6">
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="queue" className="gap-1.5">
            Queue
            {proposals.length > 0 && (
              <Badge variant="secondary" className="tabular-nums">
                {proposals.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="calls" className="gap-1.5">
            Calls
            {sessions.length > 0 && (
              <Badge variant="secondary" className="tabular-nums">
                {sessions.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="autopilot">Autopilot</TabsTrigger>
          <TabsTrigger value="knowledge">Knowledge</TabsTrigger>
          <TabsTrigger value="traces">Traces</TabsTrigger>
        </TabsList>

        <TabsContent value="queue" className="flex flex-col gap-6">
          <Section title="Waiting for approval" plain={proposals.length === 0}>
            {proposals.length === 0 ? (
              <EmptyState icon={CircleCheck} title="Nothing is waiting for you.">
                <p className="text-sm text-muted-foreground">
                  When an agent suggests a change on a call, it waits here until someone decides.
                </p>
              </EmptyState>
            ) : (
              <div className="flex flex-col gap-6">
                {groupBySession(proposals, timeZone).map((group) => {
                  const decidable = group.proposals.filter((p) => p.status === "pending" && p.canDecide);
                  return (
                    <div key={group.key} className="flex flex-col gap-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                        <h3 className="text-sm font-semibold wrap-anywhere">
                          {group.proposals.length} {group.proposals.length === 1 ? "suggestion" : "suggestions"} {group.from}
                        </h3>
                        {decidable.length > 1 && <BulkDecide proposals={decidable} from={group.from} />}
                      </div>
                      <ul className="divide-y">
                        {group.proposals.map((proposal) => (
                          <li key={proposal.id} className="py-4 first:pt-0 last:pb-0">
                            <ProposalCard proposal={proposal} timeZone={timeZone} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
          </Section>
          {managesAccounts && (
            <Section
              title="Unmatched email"
              description="Mail from addresses no client has. Place each one on the book it is about."
            >
              <UnmatchedEmail timeZone={timeZone} />
            </Section>
          )}
        </TabsContent>

        <TabsContent value="calls" className="flex flex-col gap-6">
          <Section title="Recent calls" plain={sessions.length === 0}>
            {sessions.length === 0 ? (
              <EmptyState icon={PhoneOff} title="No calls yet." />
            ) : (
              <CallList sessions={sessions} timeZone={timeZone} />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="autopilot" className="flex flex-col gap-6">
          <Section title="AI autopilot">
            <AutopilotPanel autopilot={autopilot} isAdmin={isAdmin} timeZone={timeZone} />
          </Section>
          <Section title="Switches">
            <FlowSwitches
              serverEnabled={serverEnabled}
              flows={flows}
              isAdmin={isAdmin}
              timeZone={timeZone}
            />
            {other.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  Switch changes and refused callers ({other.length})
                </summary>
                <div className="mt-2">
                  <EventList events={other} timeZone={timeZone} />
                </div>
              </details>
            )}
          </Section>
        </TabsContent>

        <TabsContent value="knowledge" className="flex flex-col gap-6">
          <Section title="What June says about each question">
            <QuestionHelpPanel isAdmin={isAdmin} />
          </Section>
          <Section title="What June and the AI say about how we work">
            <KnowledgePanel isAdmin={isAdmin} />
          </Section>
        </TabsContent>

        <TabsContent value="traces" className="flex flex-col gap-6">
          <Section
            title="AI agent runs & traces"
            description="Agent runs, tool call traces, prefix cache hit ratio, and autonomy readiness."
          >
            <HarnessRunsPanel timeZone={timeZone} />
          </Section>
        </TabsContent>
      </Tabs>
    </div>
  );
}
