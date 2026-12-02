"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import type { ProjectDto } from "@/lib/domain";
import { cn } from "@/lib/utils";

const TABS = [
  ["Overview", ""],
  ["Plans", "/plans"],
  ["Briefs & book", "/briefs"],
  ["Handoff", "/handoff"],
] as const;

/** Title, client and the tabs shared by a project's screens. */
export function ProjectHeading({
  project,
  actions,
}: {
  project: Pick<ProjectDto, "id" | "bookTitle" | "clientId" | "clientName">;
  actions?: React.ReactNode;
}) {
  const pathname = usePathname();
  return (
    <div className="grid gap-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{project.bookTitle}</h1>
          <p className="text-muted-foreground">
            <Link className="hover:underline" href={`/clients/${project.clientId}`}>
              {project.clientName}
            </Link>
          </p>
        </div>
        {actions}
      </div>
      <nav aria-label="Project" className="flex gap-4 border-b text-sm">
        {TABS.map(([label, path]) => {
          const href = `/projects/${project.id}${path}`;
          const current = pathname === href;
          return (
            <Link
              key={label}
              href={href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 border-transparent pb-2",
                current ? "border-foreground font-medium" : "text-muted-foreground",
              )}
            >
              {label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
