import { Lock } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** Cautions about a plan. Staff only: never part of anything a client hears. */
export function StaffCautions({ notes }: { notes: readonly string[] }) {
  if (notes.length === 0) return null;
  return (
    <Alert className="border-theirs/30 bg-theirs-surface text-theirs">
      <Lock aria-hidden="true" />
      <AlertTitle>Staff only</AlertTitle>
      <AlertDescription className="text-foreground">
        <ul className="mt-1 list-disc pl-5">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
