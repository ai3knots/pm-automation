/** Staff view of both next steps, each clearly labelled. */
export function NextSteps({ client, internal }: { client: string | null; internal: string | null }) {
  if (!client && !internal) return <span className="text-muted-foreground">Not set</span>;
  const line = (label: string, text: string) => (
    <span className="block wrap-anywhere">
      <span className="mr-1.5 text-xs font-semibold text-muted-foreground">{label}</span>
      {text}
    </span>
  );
  return (
    <span className="grid gap-1">
      {client && line("Client", client)}
      {internal && line("Internal", internal)}
    </span>
  );
}
