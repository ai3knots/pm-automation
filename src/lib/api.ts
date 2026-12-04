// Browser-side access to our API.
export async function api<T>(
  path: string,
  options?: { method: "POST" | "PATCH"; body: unknown } | { method: "DELETE" },
) {
  const sent = options && "body" in options ? options.body : undefined;
  // A form carries files, and says for itself what it is.
  const form = sent instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method: options?.method ?? "GET",
    headers: sent === undefined || form ? undefined : { "content-type": "application/json" },
    body: sent === undefined ? undefined : form ? sent : JSON.stringify(sent),
  });
  // The session has ended: reload at sign-in, which also clears cached data.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (response.status === 401) window.location.assign("/login");
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Something went wrong");
  return data as T;
}
