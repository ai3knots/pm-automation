import { Check } from "lucide-react";

import type { Tone } from "@/components/status";
import { cn } from "@/lib/utils";

const BAR: Record<Tone, string> = {
  idle: "bg-idle",
  ours: "bg-ours",
  theirs: "bg-theirs",
  done: "bg-done",
  alert: "bg-destructive",
};

/** Where something has got to along a fixed path. */
export function Stepper({
  label,
  steps,
  current,
  tone = "ours",
}: {
  label: string;
  steps: string[];
  /** The step it is on. */
  current: number;
  /** Whose move it is at that step. "done" marks the whole path as walked. */
  tone?: Tone;
}) {
  // Too many names to fit side by side in a narrow space: there, only the bars
  // are drawn, and the current step is named underneath.
  const crowded = steps.length > 5;
  return (
    <div className="@container flex flex-col gap-1.5">
      <ol
        aria-label={label}
        className="grid gap-x-1.5 gap-y-3"
        style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
      >
        {steps.map((step, index) => {
          const here = index === current;
          const passed = index < current || (here && tone === "done");
          return (
            <li
              key={step}
              aria-current={here ? "step" : undefined}
              className="flex min-w-0 flex-col gap-1.5"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "h-1.5 rounded-full",
                  here ? BAR[tone] : passed ? "bg-foreground/45" : "bg-border",
                )}
              />
              <span
                className={cn(
                  "flex flex-wrap items-center gap-1 text-xs leading-tight wrap-anywhere @lg:text-sm",
                  here ? "font-semibold" : "text-muted-foreground",
                  crowded && "@max-xl:sr-only",
                )}
              >
                {passed && <Check aria-hidden="true" className="hidden size-3.5 @lg:block" />}
                {step}
                {passed && !here && <span className="sr-only">(passed)</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {crowded && (
        <p aria-hidden="true" className="text-sm @xl:hidden">
          <span className="font-semibold">{steps[current]}</span>
          <span className="text-muted-foreground">
            , step {current + 1} of {steps.length}
          </span>
        </p>
      )}
    </div>
  );
}
