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
  return (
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
                "flex flex-wrap items-center gap-1 text-xs leading-tight break-words sm:text-sm",
                here ? "font-semibold" : "text-muted-foreground",
              )}
            >
              {passed && <Check aria-hidden="true" className="hidden size-3.5 sm:block" />}
              {step}
              {passed && !here && <span className="sr-only">(passed)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
