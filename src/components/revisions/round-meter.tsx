import type { RoundSummary } from "@/lib/domain";
import { cn } from "@/lib/utils";

/**
 * The allowance as slots: filled for rounds used, red for those past it that
 * still need a decision, green for those given at no charge. Always shown beside
 * the same thing in words, so it is hidden from screen readers.
 */
export function RoundMeter({
  rounds,
  next,
}: {
  rounds: RoundSummary;
  /** Also draw the round about to be recorded. */
  next?: boolean;
}) {
  const { used, policy, allowed, over } = rounds;
  if (policy !== "limited" || allowed === null) return null;
  const total = Math.max(allowed, used + (next ? 1 : 0));
  if (total === 0 || total > 12) return null;
  return (
    <div aria-hidden="true" className="flex max-w-xs gap-1">
      {Array.from({ length: total }, (_, index) => {
        const beyond = index >= allowed;
        const taken = index < used;
        const coming = next && index === used;
        const free = beyond && index < used - over;
        return (
          <span
            key={index}
            className={cn(
              "h-2 flex-1 rounded-full",
              taken ? (free ? "bg-done" : beyond ? "bg-destructive" : "bg-foreground/55") : "bg-border",
              coming && (beyond ? "bg-destructive/45" : "bg-ours/45"),
            )}
          />
        );
      })}
    </div>
  );
}
