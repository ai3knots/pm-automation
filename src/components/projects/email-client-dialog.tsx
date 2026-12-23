"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, Send, CircleAlert } from "lucide-react";
import { toast } from "sonner";
import { useState } from "react";

import { FileThumb } from "@/components/attachments/file-preview";
import { FormDialog } from "@/components/form-dialog";
import {
  CheckField,
  FormError,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { FieldGroup, FieldLegend, FieldSet } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import type { ClientEmailInfo } from "@/lib/account-work";
import { api } from "@/lib/api";

const NOT_ALLOWED = "That address is not allowed for email yet; ask an admin to add it";

/** A client-work card a file is sent from, which can then wait on the client. */
export type SendingCard = {
  id: string;
  work: string;
  inWaiting: boolean;
  /** Everything on the card, so that several can go in one email. */
  files: { id: string; name: string; sentToClientAt: string | null }[];
};

type Props = {
  projectId: string;
  bookTitle: string;
  /** A file from one of the book's cards, sent with the email. */
  file?: { id: string; name: string };
  card?: SendingCard;
  onSent?: () => void;
};

function EmailForm({ projectId, bookTitle, file, card, onSent }: Props) {
  const queryClient = useQueryClient();
  const info = useQuery({
    queryKey: ["projects", projectId, "client-email"],
    queryFn: () => api<ClientEmailInfo>(`/projects/${projectId}/emails`),
  });
  const work = card?.work ?? "files";
  // Only the file it was opened from is ticked, so nothing goes to the client by accident.
  const [picked, setPicked] = useState<string[]>(file ? [file.id] : []);
  const [values, setValues] = useState({
    subject: card ? `Your ${work} for ${bookTitle}` : "",
    // Null until edited, so the greeting can wait for the client's name.
    text: null as string | null,
    move: !!card && !card.inWaiting,
    nextStep: card ? `Review the ${work} and send your feedback` : "",
  });
  const greeting = info.data
    ? card
      ? `Hello ${info.data.clientName},\n\nPlease find attached your ${work} for "${bookTitle}". Have a look and reply to this email with any changes you would like, or let us know it is approved.\n\nMarketing & Publishing House`
      : `Hello ${info.data.clientName},\n\n\n\nMarketing & Publishing House`
    : "";
  const text = values.text ?? greeting;

  const send = useMutation({
    mutationFn: async () => {
      await api(`/projects/${projectId}/emails`, {
        method: "POST",
        body: { subject: values.subject, text, attachmentIds: picked },
      });
      if (!card || !values.move) return { moved: false };
      // The email has gone; a refused move is said, not treated as a failed send.
      try {
        await api(`/tasks/${card.id}`, {
          method: "PATCH",
          body: { stage: "waiting", clientNextStep: values.nextStep.trim() || null },
        });
        return { moved: true };
      } catch (error) {
        toast.error(`Sent, but the card was not moved: ${(error as Error).message}`);
        return { moved: false };
      }
    },
    onSuccess: async ({ moved }) => {
      toast.success(moved ? "Sent to the client. The card is waiting on them" : "Sent to the client");
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSent?.();
    },
  });

  function set<K extends keyof typeof values>(name: K, value: (typeof values)[K]) {
    send.reset();
    setValues((current) => ({ ...current, [name]: value }));
  }

  if (info.error) return <FormError error={info.error} />;
  if (!info.data) return <Skeleton className="h-64" />;
  const { to, allowed, canSend } = info.data;
  const refusal = !canSend
    ? "Only the project’s PM or AM, or an admin, can email the client"
    : !to
      ? "The client has no email address. Add one on their record first"
      : !allowed
        ? NOT_ALLOWED
        : null;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send.mutate();
      }}
    >
      <FieldGroup className="gap-4">
        <p className="text-sm">
          <span className="text-muted-foreground">To </span>
          {to ?? "no address on the client’s record"}
        </p>
        {refusal && (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{refusal}</AlertTitle>
          </Alert>
        )}
        <TextField
          label="Subject"
          required
          maxLength={200}
          value={values.subject}
          onChange={(value) => set("subject", value)}
        />
        <TextAreaField
          label="Message"
          required
          rows={9}
          maxLength={10_000}
          value={text}
          onChange={(value) => set("text", value)}
        />
        {card && (
          <FieldSet className="gap-3">
            <FieldLegend variant="label">Files to send ({picked.length})</FieldLegend>
            {card.files.map((f) => (
              <div key={f.id} className="flex items-center gap-3">
                <FileThumb name={f.name} href={`/api/attachments/${f.id}`} />
                <CheckField
                  label={f.sentToClientAt ? `${f.name} (already sent)` : f.name}
                  checked={picked.includes(f.id)}
                  onChange={(checked) => {
                    send.reset();
                    setPicked((now) => (checked ? [...now, f.id] : now.filter((id) => id !== f.id)));
                  }}
                />
              </div>
            ))}
          </FieldSet>
        )}
        {card && (
          <>
            <CheckField
              label="Move the card to Waiting for Feedback"
              checked={values.move}
              onChange={(checked) => set("move", checked)}
            />
            {values.move && (
              <TextField
                label="Client next step"
                hint="What the client is told they need to do."
                maxLength={200}
                value={values.nextStep}
                onChange={(value) => set("nextStep", value)}
              />
            )}
          </>
        )}
        <FormError error={send.error} />
        <SubmitButton
          pending={send.isPending}
          pendingLabel="Sending…"
          disabled={refusal !== null || (!!card && picked.length === 0)}
          className="self-start"
        >
          <Send data-icon="inline-start" aria-hidden="true" />
          Send
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}

/** Opens a form to email the client from the CRM, with a card's file if one is given. */
export function EmailClientDialog({
  trigger,
  size,
  variant = "outline",
  ...props
}: Props & {
  trigger: string;
  size?: "sm" | "default";
  variant?: "outline" | "ghost" | "default";
}) {
  return (
    <FormDialog
      title={props.file ? "Send to client" : "Email the client"}
      description={
        props.file
          ? "The files you tick go as attachments and are marked sent to the client."
          : "It goes from the company mailbox to the address on the client’s record."
      }
      trigger={trigger}
      triggerLabel={props.file ? `Send ${props.file.name} to the client` : undefined}
      variant={variant}
      size={size}
      icon={
        props.file ? (
          <Send data-icon="inline-start" aria-hidden="true" />
        ) : (
          <Mail data-icon="inline-start" aria-hidden="true" />
        )
      }
      wide
    >
      {(close) => (
        <EmailForm
          {...props}
          onSent={() => {
            props.onSent?.();
            close();
          }}
        />
      )}
    </FormDialog>
  );
}
