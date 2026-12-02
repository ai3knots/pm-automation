"use client";

import { useState } from "react";

import { authClient } from "@/auth/client";
import { FormError, SubmitButton, TextField } from "@/components/form-fields";
import { FieldGroup } from "@/components/ui/field";

export function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const result = await authClient.signIn.email({ email, password });
    if (result.error) {
      // One message for every failure, so it does not reveal which accounts exist.
      setError(
        result.error.status === 429
          ? "Too many attempts. Wait a moment and try again."
          : "Sign-in failed. Check your email and password.",
      );
      setPending(false);
      return;
    }
    // A full load on purpose, so nothing cached from an earlier session is shown.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/my-work");
  }

  return (
    // method="post" keeps the password out of the URL if the page script has not loaded.
    <form method="post" onSubmit={signIn}>
      <FieldGroup className="gap-4">
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={setEmail}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={setPassword}
        />
        <FormError error={error} />
        <SubmitButton pending={pending} pendingLabel="Signing in…">
          Sign in
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
