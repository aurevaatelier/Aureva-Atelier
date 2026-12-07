const ORIGIN = 'https://same-origin.invalid';

/**
 * Where to send the browser after sign-in (`?next=`): only a path on this site, never another
 * origin. Browsers treat `\` like `/` and silently drop tabs and newlines, so `/\evil.com` and
 * `/<TAB>/evil.com` mean `//evil.com` - a different site. Anything with a backslash or a control
 * character is refused, and the value must still resolve to this origin once parsed.
 */
export function safeRelativePath(next: string | null | undefined, fallback = '/account'): string {
  if (!next || next.length > 2000 || !next.startsWith('/') || next.startsWith('//')) {
    return fallback;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  try {
    const url = new URL(next, ORIGIN);
    if (url.origin !== ORIGIN) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
