import { ClipboardList, FileText, Mail, Phone } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { type CommentSource, sourceHref } from "@/lib/comment-sources";

function SourceIcon({ kind }: { kind: CommentSource["kind"] }) {
  switch (kind) {
    case "call":
      return <Phone className="size-3 shrink-0" aria-hidden="true" />;
    case "email":
      return <Mail className="size-3 shrink-0" aria-hidden="true" />;
    case "brief":
      return <FileText className="size-3 shrink-0" aria-hidden="true" />;
    case "handoff":
      return <ClipboardList className="size-3 shrink-0" aria-hidden="true" />;
  }
}

/** Grounded source chips for AI comments and proposals. Clickable for account management. */
export function SourceLinks({
  projectId,
  sources,
  linked,
}: {
  projectId: string;
  sources: CommentSource[];
  linked: boolean;
}) {
  if (sources.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">Grounded in:</span>
      {sources.map((source, index) => {
        const key = `${source.kind}-${index}`;
        const title = source.quote ? `“${source.quote}”` : source.label;
        return linked ? (
          <Link
            key={key}
            href={sourceHref(projectId, source)}
            title={title}
            className="inline-flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-0.5 text-foreground transition-colors hover:border-primary/40 hover:bg-accent"
          >
            <SourceIcon kind={source.kind} />
            <span className="max-w-52 truncate">{source.label}</span>
          </Link>
        ) : (
          <Badge key={key} variant="outline" title={title} className="gap-1 font-normal">
            <SourceIcon kind={source.kind} />
            <span className="max-w-52 truncate">{source.label}</span>
          </Badge>
        );
      })}
    </div>
  );
}
