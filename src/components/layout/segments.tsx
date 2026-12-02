import { GuardedLink } from "@/components/layout/guarded-link";
import { cn } from "@/lib/utils";

/** A few ways of looking at the same page, each with its own address. */
export function Segments({
  label,
  items,
}: {
  label: string;
  items: { label: string; href: string; selected: boolean }[];
}) {
  return (
    <nav aria-label={label} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border bg-card p-1">
      {items.map((item) => (
        <GuardedLink
          key={item.label}
          href={item.href}
          aria-current={item.selected ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1 text-sm",
            item.selected
              ? "bg-primary font-semibold text-primary-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {item.label}
        </GuardedLink>
      ))}
    </nav>
  );
}
