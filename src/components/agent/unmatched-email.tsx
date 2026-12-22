"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { FormDialog } from "@/components/form-dialog";
import { FormError, SelectField, SubmitButton } from "@/components/form-fields";
import { Section } from "@/components/layout/section";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import type { UnmatchedEmailDto } from "@/lib/account-work";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/dates";
import type { ProjectDto } from "@/lib/domain";

function PlaceForm({ email, onSaved }: { email: UnmatchedEmailDto; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [projectId, setProjectId] = useState("");
  const books = useQuery({
    queryKey: ["projects", "list"],
    queryFn: () => api<ProjectDto[]>("/projects"),
  });
  const place = useMutation({
    mutationFn: () => api(`/emails/${email.id}/place`, { method: "POST", body: { projectId } }),
    meta: { success: "Placed. It is on the book’s timeline now" },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["emails", "unmatched"] });
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSaved();
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        place.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <p className="text-sm wrap-anywhere">
          From {email.address}: {email.subject}
        </p>
        {books.error ? (
          <FormError error={books.error} />
        ) : !books.data ? (
          <Skeleton className="h-9" />
        ) : (
          <SelectField
            label="Book"
            hint="The email is placed on this book and its client."
            placeholder="Choose a book"
            value={projectId}
            onChange={(value) => {
              place.reset();
              setProjectId(value);
            }}
            options={books.data
              .filter((p) => p.state !== "cancelled")
              .map((p) => ({ value: p.id, label: `${p.bookTitle} (${p.clientName})` }))}
          />
        )}
        <p className="text-sm text-muted-foreground">
          Files sent with it were not kept, as the sender was not known. Ask the client to send
          them again if they are needed.
        </p>
        <FormError error={place.error} />
        <SubmitButton pending={place.isPending} disabled={!projectId} className="self-start">
          Place email
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

/** Mail from addresses no client has, to put on the right book. Nothing shows when there is none. */
export function UnmatchedEmail({ timeZone }: { timeZone: string }) {
  const unmatched = useQuery({
    queryKey: ["emails", "unmatched"],
    queryFn: () => api<UnmatchedEmailDto[]>("/emails/unmatched"),
  });
  if (unmatched.error) return <FormError error={unmatched.error} />;
  if (!unmatched.data?.length) return null;
  return (
    <Section title={`Email from unknown addresses (${unmatched.data.length})`}>
    <ul className="divide-y text-sm">
      {unmatched.data.map((email) => (
        <li key={email.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium wrap-anywhere">{email.subject}</span>
              <span className="text-xs text-muted-foreground wrap-anywhere">
                {email.address}, <span className="tabular-nums">{formatDateTime(email.occurredAt, timeZone)}</span>
                {email.senderVerified === false && ". The sender could not be verified"}
              </span>
            </div>
            <FormDialog title="Place on client and book" trigger="Place" variant="outline" size="sm">
              {(close) => <PlaceForm email={email} onSaved={close} />}
            </FormDialog>
          </div>
          {email.body && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">Read it</summary>
              <p className="mt-1 rounded-md border bg-muted/20 p-2 wrap-anywhere whitespace-pre-wrap">
                {email.body}
              </p>
            </details>
          )}
          {email.heldBack && (
            <p className="text-xs text-muted-foreground">Taken out, as it read like {email.heldBack}.</p>
          )}
        </li>
      ))}
    </ul>
    </Section>
  );
}
