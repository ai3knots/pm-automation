import "server-only";

// The address a request came from, recorded in the security log.
export function extractClientIp(headers: Headers | Record<string, string | string[] | undefined>): string | null {
  const getHeader = (name: string): string | null => {
    if (headers instanceof Headers) return headers.get(name);
    const val = headers[name] ?? headers[name.toLowerCase()];
    if (Array.isArray(val)) return val[0] ?? null;
    return val ?? null;
  };

  const hopsRaw = process.env.TRUSTED_PROXY_HOPS;
  const hops = hopsRaw !== undefined ? Math.max(0, Number.parseInt(hopsRaw, 10) || 0) : 1;

  const xff = getHeader("x-forwarded-for");
  let rawIp: string | null = null;

  if (xff && hops > 0) {
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      rawIp = parts[Math.max(0, parts.length - hops)] ?? null;
    }
  }

  if (!rawIp) {
    rawIp = getHeader("x-real-ip") ?? getHeader("cf-connecting-ip");
  }

  if (!rawIp) return null;
  const trimmed = rawIp.trim();
  if (trimmed.startsWith("::ffff:")) {
    return trimmed.slice("::ffff:".length);
  }
  return trimmed;
}
