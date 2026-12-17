"use client";

import { CircleCheck } from "lucide-react";
import { useState } from "react";

import { authClient } from "@/auth/client";
import { FormError, SubmitButton, TextField } from "@/components/form-fields";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { MIN_PASSWORD_LENGTH } from "@/lib/domain";

const blank = { currentPassword: "", newPassword: "", repeat: "" };

export function PasswordForm() {
  const [values, setValues] = useState(blank);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaved(false);
    if (values.newPassword !== values.repeat) {
      setError("The two new passwords do not match.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await authClient.changePassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
        // Signs out every other device, in case the old password was known to someone else.
        revokeOtherSessions: true,
      });
      if (result.error) {
        setError(
          result.error.status === 429
            ? "Too many attempts. Wait a moment and try again."
            : result.error.code === "INVALID_PASSWORD"
              ? "Your current password is not correct."
              : (result.error.message ?? "The password could not be changed."),
        );
        return;
      }
      setValues(blank);
      setSaved(true);
    } catch {
      setError("Network error while changing password. Please try again.");
    } finally {
      setPending(false);
    }
  }

  const field = (name: keyof typeof values) => ({
    type: "password",
    required: true,
    value: values[name],
    onChange: (value: string) => {
      setSaved(false);
      setError(null);
      setValues((current) => ({ ...current, [name]: value }));
    },
  });

  return (
    <form method="post" onSubmit={submit}>
      <FieldGroup className="gap-4">
        <TextField
          label="Current password"
          autoComplete="current-password"
          {...field("currentPassword")}
        />
        <TextField
          label={`New password (${MIN_PASSWORD_LENGTH}+ characters)`}
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          {...field("newPassword")}
        />
        <TextField label="Repeat new password" autoComplete="new-password" {...field("repeat")} />
        <FormError error={error} />
        {saved && (
          <Alert role="status" className="border-done/30 bg-done-surface">
            <CircleCheck aria-hidden="true" />
            <AlertTitle>Password changed. Your other devices have been signed out.</AlertTitle>
          </Alert>
        )}
        <SubmitButton pending={pending} pendingLabel="Changing password…" className="self-start">
          Change password
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
