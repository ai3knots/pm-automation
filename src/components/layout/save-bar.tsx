import { CircleCheck } from "lucide-react";

import { FormError, SubmitButton } from "@/components/form-fields";

/**
 * The foot of a long page form, kept in view: whether anything is unsaved, and
 * the button that saves it. Sits at the bottom of a padded card.
 */
export function SaveBar({
  dirty,
  pending,
  error,
  saved,
  label,
}: {
  dirty: boolean;
  pending: boolean;
  error: Error | null;
  /** Said after a save, until something changes again. */
  saved: string | null;
  label: string;
}) {
  return (
    <div data-save-bar className="sticky bottom-0 -mx-4 -mb-4 flex flex-col gap-2 rounded-b-xl border-t bg-card px-4 py-3 sm:-mx-5 sm:-mb-5 sm:px-5">
      <FormError error={error} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SubmitButton pending={pending}>{label}</SubmitButton>
        {dirty ? (
          <span className="text-sm text-muted-foreground">Not saved yet.</span>
        ) : (
          saved && (
            <span role="status" className="flex items-center gap-1.5 text-sm text-done">
              <CircleCheck aria-hidden="true" className="size-4" />
              {saved}
            </span>
          )
        )}
      </div>
    </div>
  );
}
