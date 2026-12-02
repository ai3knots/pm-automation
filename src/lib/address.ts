/**
 * Writes filters into the address without loading the page again. Empty ones are
 * taken out; anything else already there is left alone. Components reading
 * `useSearchParams` follow along.
 */
export function setAddress(values: Record<string, string>) {
  const url = new URL(window.location.href);
  for (const [name, value] of Object.entries(values)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  window.history.replaceState(null, "", url);
}
