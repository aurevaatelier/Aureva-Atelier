/**
 * Query parameters that grant access to something (guest order links, reset links) or carry
 * personal data. Their values are replaced before a URL is logged or sent to monitoring.
 */
const SENSITIVE_PARAMS =
  /^(token|access_?token|refresh_?token|password|code|email|phone|signature)$/i;

/** Returns the URL with sensitive query values replaced by "[Filtered]". Never throws. */
export function scrubUrl(url: string): string {
  const q = url.indexOf('?');
  if (q === -1) return url;
  const path = url.slice(0, q);
  const params = url
    .slice(q + 1)
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      const key = eq === -1 ? pair : pair.slice(0, eq);
      let name = key;
      try {
        name = decodeURIComponent(key);
      } catch {
        /* keep the raw key */
      }
      return eq !== -1 && SENSITIVE_PARAMS.test(name) ? `${key}=[Filtered]` : pair;
    });
  return `${path}?${params.join('&')}`;
}

/** Same rule for an already-parsed query object (pino's request serializer logs one). */
export function scrubQuery(query: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(query).map(([k, v]) => [k, SENSITIVE_PARAMS.test(k) ? '[Filtered]' : v]),
  );
}
