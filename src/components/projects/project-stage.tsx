import { Stepper } from "@/components/layout/stepper";
import type { Tone } from "@/components/status";
import { PROJECT_STAGES, type ProjectDto, STAGE_LABELS } from "@/lib/domain";

const STAGE_STEPS = PROJECT_STAGES.map((stage) => STAGE_LABELS[stage]);

function stageTone({ stage, state }: Pick<ProjectDto, "stage" | "state">): Tone {
  if (state === "completed" || stage === "published") return "done";
  return state === "active" ? "ours" : "idle";
}

/** The top of every Overview: how far the book is, and the facts about it. */
export function ProjectStage({
  project,
  facts,
}: {
  project: Pick<ProjectDto, "stage" | "state">;
  facts: [term: string, value: string][];
}) {
  return (
    <div className="flex flex-col gap-4">
      <Stepper
        label="Stage of the project"
        steps={STAGE_STEPS}
        current={PROJECT_STAGES.indexOf(project.stage)}
        tone={stageTone(project)}
      />
      <dl className="grid grid-cols-2 gap-x-10 gap-y-3 text-sm sm:flex sm:flex-wrap">
        {facts.map(([term, value]) => (
          <div key={term} className="min-w-0">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
