import Link from "next/link";

import { Section } from "@/components/layout/section";
import { ToneBadge, type Tone } from "@/components/status";
import {
  type BriefingDto,
  BRIEFING_STATUS_LABELS,
  type BriefingStatus,
  RISK_LABELS,
} from "@/lib/ai-briefing";
import { formatDateTime } from "@/lib/dates";

const TONES: Record<BriefingStatus, Tone> = { on_track: "done", watch: "idle", act_now: "alert" };
const WHO = { pm: "PM", am: "AM", admin: "Admin", team: "Team" } as const;
const WHEN = { today: "today", this_week: "this week", later: "later" } as const;

/** What the AI thinks about one book. Advice for the PM and AM; it changes nothing. */
export function BriefingBody({ briefing, timeZone }: { briefing: BriefingDto; timeZone?: string }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <ToneBadge tone={TONES[briefing.status]}>{BRIEFING_STATUS_LABELS[briefing.status]}</ToneBadge>
        <span className="wrap-anywhere">{briefing.summary}</span>
      </p>
      {briefing.risks.length > 0 && (
        <ul className="flex flex-col gap-2">
          {briefing.risks.map((risk) => (
            <li key={`${risk.kind}-${risk.title}`} className="flex flex-col gap-0.5">
              <span className="font-semibold">
                {RISK_LABELS[risk.kind]}: {risk.title}
              </span>
              <span className="text-muted-foreground">{risk.detail}</span>
            </li>
          ))}
        </ul>
      )}
      {briefing.nextSteps.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="font-semibold">Next</span>
          <ul className="list-disc pl-5">
            {briefing.nextSteps.map((step) => (
              <li key={step.title}>
                <span className="font-medium">{step.title}</span> ({WHO[step.who]}, {WHEN[step.urgency]}):{" "}
                <span className="text-muted-foreground">{step.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <span className="text-xs text-muted-foreground">
        Written by the AI{timeZone ? `, ${formatDateTime(briefing.updatedAt, timeZone)}` : ""}. It is advice, so check it.
      </span>
    </div>
  );
}

/** On the project page. */
export function BriefingSection({
  briefing,
  timeZone,
}: {
  briefing: BriefingDto | null;
  timeZone: string;
}) {
  if (!briefing) return null;
  return (
    <Section title="AI briefing">
      <BriefingBody briefing={briefing} timeZone={timeZone} />
    </Section>
  );
}

/** On My work: only the books that need a look. */
export function BriefingList({ briefings }: { briefings: BriefingDto[] }) {
  if (briefings.length === 0) return null;
  return (
    <Section title="AI briefing" description="Books the AI thinks need a look, most urgent first.">
      <ul className="divide-y">
        {briefings.map((briefing) => (
          <li key={briefing.projectId} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
            <Link href={`/projects/${briefing.projectId}`} className="font-semibold hover:underline">
              {briefing.bookTitle}
            </Link>
            <BriefingBody briefing={briefing} />
          </li>
        ))}
      </ul>
    </Section>
  );
}
