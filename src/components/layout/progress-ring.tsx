import { AnimatedCircularProgressBar } from "@/components/ui/animated-circular-progress-bar";

/** How much of a set is answered. The words beside it say the same for screen readers. */
export function ProgressRing({ done, total }: { done: number; total: number }) {
  return (
    <div aria-hidden="true" className="shrink-0">
      <AnimatedCircularProgressBar
        className="size-20 text-sm tabular-nums"
        value={done}
        max={Math.max(total, 1)}
        gaugePrimaryColor={done >= total ? "var(--done)" : "var(--ours)"}
        gaugeSecondaryColor="var(--border)"
      >
        {done}/{total}
      </AnimatedCircularProgressBar>
    </div>
  );
}
