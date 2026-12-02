import { Lock } from "lucide-react";

/** Cautions about a plan. Staff only: never part of anything a client hears. */
export function StaffCautions({ notes }: { notes: readonly string[] }) {
  if (notes.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="Staff only"
      className="rounded-lg border border-theirs/30 bg-theirs-surface p-3 text-sm"
    >
      <p className="flex items-center gap-2 font-semibold text-theirs">
        <Lock aria-hidden="true" className="size-4" />
        Staff only
      </p>
      <ul className="mt-1 list-disc pl-5">
        {notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </div>
  );
}
