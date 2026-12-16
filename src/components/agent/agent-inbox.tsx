"use client";

import { useQuery } from "@tanstack/react-query";
import { CircleCheck, PhoneOff } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { FormError } from "@/components/form-fields";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { Section } from "@/components/layout/section";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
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

function SessionViewer({ timeZone }: { timeZone: string }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const sessionId = searchParams.get("session");
  if (!sessionId) return null;

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) router.replace("/agent-inbox", { scroll: false });
      }}
    >
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Call transcript &amp; details</SheetTitle>
        </SheetHeader>
        <div className="px-4 pb-6">
          <CallDetail id={sessionId} timeZone={timeZone} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function AgentInbox({
  initialInbox,
  isAdmin,
  managesAccounts,
}: {
  initialInbox: AgentInboxDto;
  isAdmin: boolean;
  /** Account management places email that came in unmatched. */
  managesAccounts: boolean;
}) {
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
                      <ProposalCard key={proposal.id} proposal={proposal} timeZone={timeZone} />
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
      <Section title="Recent calls" plain={sessions.length === 0}>
        {sessions.length === 0 ? (
          <EmptyState icon={PhoneOff} title="No calls yet." />
        ) : (
          <CallList sessions={sessions} timeZone={timeZone} />
        )}
      </Section>
      <Section title="AI autopilot">
        <AutopilotPanel autopilot={autopilot} isAdmin={isAdmin} timeZone={timeZone} />
      </Section>
      <Section
        title="AI agent runs & traces"
        description="Multi-turn coordinator runs, tool call traces, prefix cache hit ratio, and autonomy readiness."
      >
        <HarnessRunsPanel timeZone={timeZone} />
      </Section>
      <Section title="What June says about each question">
        <QuestionHelpPanel isAdmin={isAdmin} />
      </Section>
      <Section title="What June and the AI say about how we work">
        <KnowledgePanel isAdmin={isAdmin} />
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
    </div>
  );
}
