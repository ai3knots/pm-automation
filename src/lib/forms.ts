/**
 * The values that differ from when the form opened. Sending only these means an
 * edit cannot undo a colleague's newer change to another field.
 */
export function changedFields<T extends Record<string, unknown>>(
  values: T,
  initial: T,
): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => value !== initial[key]),
  ) as Partial<T>;
}
