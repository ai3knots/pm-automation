"use client";

import { useState } from "react";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What a page form holds beside what is saved. When the saved record changes
 * underneath (a brief was copied in, say), untouched fields show the new values
 * and anything typed and not yet saved is kept.
 */
export function useDraft<T extends Record<string, unknown>>(latest: T) {
  const [saved, setSaved] = useState(latest);
  const [values, setValues] = useState(latest);
  const [seen, setSeen] = useState(() => JSON.stringify(latest));

  if (JSON.stringify(latest) !== seen) {
    setSeen(JSON.stringify(latest));
    setValues(
      Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
          key,
          same(value, saved[key]) ? latest[key] : value,
        ]),
      ) as T,
    );
    setSaved(latest);
  }

  return {
    values,
    /** What was last saved, to tell which fields this person changed. */
    saved,
    dirty: !same(values, saved),
    set<K extends keyof T>(key: K, value: T[K]) {
      setValues((current) => ({ ...current, [key]: value }));
    },
    /** Call with what was sent, once the server has accepted it. */
    accept: setSaved,
  };
}
