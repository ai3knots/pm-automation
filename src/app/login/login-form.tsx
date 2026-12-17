"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

import { authClient } from "@/auth/client";
import { FormError, SubmitButton, TextField } from "@/components/form-fields";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function LoginForm({ redirectTo = "/my-work" }: { redirectTo?: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function signIn(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await authClient.signIn.email({ email, password });
      if (result.error) {
        // One message for every failure, so it does not reveal which accounts exist.
        setError(
          result.error.status === 429
            ? "Too many attempts. Wait a moment and try again."
            : "Sign-in failed. Check your email and password.",
        );
        return;
      }
      const target =
        redirectTo.startsWith("/") && !redirectTo.startsWith("//") ? redirectTo : "/my-work";
      // A full load on purpose, so nothing cached from an earlier session is shown.
      window.location.assign(target);
    } catch {
      setError("Network error while signing in. Please try again.");
    } finally {
      setPending(false);
    }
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
        <Field className="gap-1.5">
          <FieldLabel htmlFor="login-password">Password</FieldLabel>
          <div className="relative flex items-center">
            <Input
              id="login-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pr-10"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="absolute right-1"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </Button>
          </div>
        </Field>
        <FormError error={error} />
        <SubmitButton pending={pending} pendingLabel="Signing in…">
          Sign in
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
