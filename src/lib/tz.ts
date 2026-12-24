/**
 * The reader's time zone travels in a cookie set by the page (see the inline script in app/layout.tsx),
 * so dates rendered on the server read the way they do on the reader's own clock. Servers run in UTC.
 */
export const TZ_COOKIE = "tz";

export function validTimeZone(raw: string | undefined | null): string | null {
  if (!raw || raw.length > 64) return null;
  try {
    const tz = decodeURIComponent(raw);
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

export function timeZoneFromCookies(header: string | null): string | null {
  const pair = header?.split(/;\s*/).find((c) => c.startsWith(`${TZ_COOKIE}=`));
  return validTimeZone(pair?.slice(TZ_COOKIE.length + 1));
}
