/** Cautions about a plan. Staff only: never part of anything a client hears. */
export function StaffCautions({ notes }: { notes: readonly string[] }) {
  if (notes.length === 0) return null;
  return (
    <div role="note" aria-label="Staff only" className="rounded-md border bg-muted p-2 text-sm">
      <p className="font-medium">Staff only</p>
      <ul className="list-disc pl-5">
        {notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </div>
  );
}
