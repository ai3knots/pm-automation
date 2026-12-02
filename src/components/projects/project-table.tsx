import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { type ProjectDto, STAGE_LABELS, STATE_LABELS } from "@/lib/domain";

export function ProjectTable({ projects }: { projects: ProjectDto[] }) {
  if (projects.length === 0) return <p className="text-muted-foreground">No projects yet.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Book</TableHead>
          <TableHead>Client</TableHead>
          <TableHead>Stage</TableHead>
          <TableHead>State</TableHead>
          <TableHead>PM</TableHead>
          <TableHead>AM</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {projects.map((project) => (
          <TableRow key={project.id}>
            <TableCell className="font-medium">
              <Link className="hover:underline" href={`/projects/${project.id}`}>
                {project.bookTitle}
              </Link>
            </TableCell>
            <TableCell>
              <Link className="hover:underline" href={`/clients/${project.clientId}`}>
                {project.clientName}
              </Link>
            </TableCell>
            <TableCell>{STAGE_LABELS[project.stage]}</TableCell>
            <TableCell>
              <Badge variant={project.state === "active" ? "default" : "secondary"}>
                {STATE_LABELS[project.state]}
              </Badge>
            </TableCell>
            <TableCell>{project.pmName ?? "—"}</TableCell>
            <TableCell>{project.amName ?? "—"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
