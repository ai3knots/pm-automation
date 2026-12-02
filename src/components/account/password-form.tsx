"use client";

import { useState } from "react";

import { authClient } from "@/auth/client";
import { FormError, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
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
    const result = await authClient.changePassword({
      currentPassword: values.currentPassword,
      newPassword: values.newPassword,
      // Signs out every other device, in case the old password was known to someone else.
      revokeOtherSessions: true,
    });
    setPending(false);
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
  }

  const field = (name: keyof typeof values) => ({
    type: "password",
    required: true,
    value: values[name],
    onChange: (value: string) => {
      setSaved(false);
      setValues((current) => ({ ...current, [name]: value }));
    },
  });

  return (
    <form method="post" className="grid gap-4" onSubmit={submit}>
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
        <p role="status" className="text-sm">
          Password changed. Your other devices have been signed out.
        </p>
      )}
      <Button type="submit" className="justify-self-start" disabled={pending}>
        {pending ? "Saving…" : "Change password"}
      </Button>
    </form>
  );
}
