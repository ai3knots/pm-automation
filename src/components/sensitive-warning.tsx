import { ShieldAlert } from "lucide-react";

/** Shown on every form with free text. Timeline history cannot be edited or deleted. */
export function SensitiveWarning() {
  return (
    <p
      role="note"
      className="flex gap-2 rounded-md border border-theirs/30 bg-theirs-surface px-3 py-2 text-xs text-theirs"
    >
      <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>
        Never type passwords, account logins, dates of birth, home addresses or ID or payment details
        here. What you save can be copied into a history that cannot be erased.
      </span>
    </p>
  );
}
