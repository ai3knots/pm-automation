// Remembers whether any form on the page holds unsaved changes, so that leaving
// can be questioned. Browser only.
"use client";

import { useEffect, useId } from "react";

const unsaved = new Set<string>();

/** True if it is fine to leave: nothing unsaved, or the person said to go. */
export function confirmLeaving() {
  if (unsaved.size === 0) return true;
  const leave = window.confirm("Leave without saving? What you typed here will be lost.");
  if (leave) unsaved.clear();
  return leave;
}

/** Call from a page form while it differs from what is saved. */
export function useUnsavedWarning(dirty: boolean) {
  const id = useId();
  useEffect(() => {
    if (!dirty) return;
    unsaved.add(id);
    // Covers closing the tab, reloading and typing another address.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      unsaved.delete(id);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, id]);
}
