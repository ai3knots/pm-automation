// What is recorded about the project itself: planning dates, size and budget.
// For the team only; none of it is part of project status or told to a client.
import { Section } from "@/components/layout/section";
import { Facts } from "@/components/plans/plan-facts";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/dates";
import type { ProjectDto } from "@/lib/domain";
import { formatMoney } from "@/lib/money";

export function ProjectRecord({ project }: { project: ProjectDto }) {
  const date = (value: string | null) => (value ? formatDate(value) : "Not set");
  return (
    <Section title="Project details" description="For the team only.">
      {project.description && (
        <p className="text-sm wrap-anywhere whitespace-pre-wrap">{project.description}</p>
      )}
      <Facts
        items={[
          ["Start date", date(project.startDate)],
          ["End date", date(project.endDate)],
          [
            "Client’s target date",
            project.clientTargetDate
              ? `${formatDate(project.clientTargetDate)}${project.clientTargetReason ? `, ${project.clientTargetReason}` : ""}`
              : "Not set",
          ],
          [
            "Estimated hours",
            project.estimatedHours === null ? "Not estimated" : String(project.estimatedHours),
          ],
          ["Budget", project.budgetCents === null ? "Not set" : formatMoney(project.budgetCents)],
          ["Project lead", project.createdByName ?? "Not recorded"],
          [
            "Tags",
            project.tags.length === 0 ? (
              "None"
            ) : (
              <ul key="tags" className="flex flex-wrap gap-1">
                {project.tags.map((tag) => (
                  <li key={tag} className="min-w-0">
                    <Badge variant="secondary" className="h-auto whitespace-normal wrap-anywhere">
                      {tag}
                    </Badge>
                  </li>
                ))}
              </ul>
            ),
          ],
        ]}
      />
    </Section>
  );
}
