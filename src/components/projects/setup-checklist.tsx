import { CircleCheck, CircleDashed } from "lucide-react";
import Link from "next/link";

import { Section } from "@/components/layout/section";
import type { ProjectDto } from "@/lib/domain";

type Step = { done: boolean; text: string; link?: { href: string; label: string } };

/** For a new project: what to record so that its work can be followed. */
export function SetupChecklist({
  project,
  hasPackage,
}: {
  project: ProjectDto;
  hasPackage: boolean;
}) {
  const base = `/projects/${project.id}`;
  const steps: Step[] = [
    project.pmId
      ? { done: true, text: "A Project Manager is assigned" }
      : { done: false, text: "Assign a Project Manager with Edit project" },
    hasPackage
      ? { done: true, text: "The package is recorded" }
      : {
          done: false,
          text: "Record what the client bought",
          link: { href: `${base}/plans`, label: "Go to plans" },
        },
    { done: false, text: "Add the first piece of client work below" },
    {
      done: false,
      text: "Fill in the handoff from front sales",
      link: { href: `${base}/handoff`, label: "Go to the handoff" },
    },
  ];
  return (
    <Section
      title="Setting up this book"
      description="This list goes away once there is client work."
    >
      <ul className="flex flex-col gap-2.5">
        {steps.map(({ done, text, link }) => (
          <li key={text} className="flex items-start gap-2.5">
            {done ? (
              <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-done" />
            ) : (
              <CircleDashed aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            )}
            <span className="flex flex-wrap gap-x-3">
              <span className={done ? "text-muted-foreground" : undefined}>
                {text}
                {done && <span className="sr-only"> (done)</span>}
              </span>
              {link && (
                <Link className="text-primary underline underline-offset-4" href={link.href}>
                  {link.label}
                </Link>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
