"use client";

import { LogOut } from "lucide-react";

import { authClient } from "@/auth/client";
import { Button } from "@/components/ui/button";
import { confirmLeaving } from "@/lib/unsaved";

export function SignOutButton() {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        if (!confirmLeaving()) return;
        await authClient.signOut();
        // A full reload, so no cached data stays in memory.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/login");
      }}
    >
      <LogOut data-icon="inline-start" aria-hidden="true" />
      Sign out
    </Button>
  );
}
