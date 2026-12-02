/** Shown on every form with free text. Timeline history cannot be edited or deleted. */
export function SensitiveWarning() {
  return (
    <p role="note" className="rounded-md border border-destructive/40 p-2 text-xs text-destructive">
      Never type passwords, account logins, dates of birth, home addresses or ID or payment details
      here. What you save can be copied into a history that cannot be erased.
    </p>
  );
}
