import { Badge } from "@/components/ui/badge";

/** Staff view of both next steps, each clearly labelled. */
export function NextSteps({ client, internal }: { client: string | null; internal: string | null }) {
  if (!client && !internal) return <span>—</span>;
  return (
    <span className="grid gap-1">
      {client && (
        <span>
          <Badge variant="default" className="mr-1.5">
            Client
          </Badge>
          {client}
        </span>
      )}
      {internal && (
        <span>
          <Badge variant="secondary" className="mr-1.5">
            Internal
          </Badge>
          {internal}
        </span>
      )}
    </span>
  );
}
