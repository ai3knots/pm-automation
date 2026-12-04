import type { PersonRef } from "@/lib/domain";
import { cn } from "@/lib/utils";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

/** How many circles before the rest become a number. */
const SHOWN = 4;

/** A card's owner and members as overlapping initials, named for screen readers. */
export function PeopleStack({ owner, members }: { owner: PersonRef; members: PersonRef[] }) {
  const everyone = [owner, ...members];
  const named =
    `Owner: ${owner.name}` +
    (members.length > 0 ? `. Members: ${members.map((m) => m.name).join(", ")}` : "");
  return (
    <span role="img" aria-label={named} title={named} className="flex shrink-0 items-center">
      {everyone.slice(0, SHOWN).map((person, index) => (
        <span
          key={person.id}
          aria-hidden="true"
          className={cn(
            "-ml-1.5 flex size-7 items-center justify-center rounded-full border-2 border-card text-xs font-semibold first:ml-0",
            index === 0 ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground",
          )}
        >
          {initials(person.name)}
        </span>
      ))}
      {everyone.length > SHOWN && (
        <span aria-hidden="true" className="ml-1 text-xs text-muted-foreground">
          +{everyone.length - SHOWN}
        </span>
      )}
    </span>
  );
}
