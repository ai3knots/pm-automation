import { ExternalLink } from "lucide-react";

export function FileLink({ url }: { url: string }) {
  return (
    <a
      className="inline-flex max-w-full items-start gap-1.5 text-sm text-primary underline underline-offset-4"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      <ExternalLink aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 break-all">{url}</span>
    </a>
  );
}
