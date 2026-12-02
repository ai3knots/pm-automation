"use client";

import Link from "next/link";

import { confirmLeaving } from "@/lib/unsaved";

/** A link that asks first if a page form holds changes that have not been saved. */
export function GuardedLink({ onNavigate, ...props }: React.ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      onNavigate={(event) => {
        if (!confirmLeaving()) event.preventDefault();
        else onNavigate?.(event);
      }}
    />
  );
}
