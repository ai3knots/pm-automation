"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";

import { authClient } from "@/auth/client";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { confirmLeaving } from "@/lib/unsaved";

export function SignOutButton() {
  const [pending, setPending] = useState(false);

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={async () => {
        if (!confirmLeaving()) return;
        setPending(true);
        try {
          await authClient.signOut();
          // A full reload, so no cached data stays in memory.
          window.location.assign("/login");
        } catch {
          setPending(false);
        }
      }}
    >
      {pending ? (
        <Spinner data-icon="inline-start" />
      ) : (
        <LogOut data-icon="inline-start" aria-hidden="true" />
      )}
      {pending ? "Signing out…" : "Sign out"}
    </Button>
  );
}
