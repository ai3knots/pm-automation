// How a purchase's terms read, shared by the Plans screen and the Package card.
import { formatDate } from "@/lib/dates";
import { PUBLISHING_PLATFORM_LABELS } from "@/lib/intake";
import type { PackagePlanDto } from "@/lib/intake-types";

export function describePlatforms(plan: Pick<PackagePlanDto, "platforms" | "platformCount">) {
  if (plan.platforms) return plan.platforms.map((p) => PUBLISHING_PLATFORM_LABELS[p]).join(", ");
  return plan.platformCount ? `${plan.platformCount} platforms (not named)` : "Not confirmed";
}

export function describeTerm({ startsOn, endsOn }: Pick<PackagePlanDto, "startsOn" | "endsOn">) {
  if (!startsOn && !endsOn) return null;
  const date = (value: string | null) => (value ? formatDate(value) : "not set");
  return `${date(startsOn)} to ${date(endsOn)}`;
}

export function Inclusions({ items }: { items: string[] }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">What the plan lists ({items.length})</summary>
      <ul className="mt-1 list-disc pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </details>
  );
}

export function Facts({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
      {items.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted-foreground">{term}</dt>
          <dd className="min-w-0 wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
