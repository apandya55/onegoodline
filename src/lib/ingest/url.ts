const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "ref_url",
  "r",
  "triedredirect",
  "showwelcome",
  "isfreemail",
  "publication_id",
  "post_id",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
  "source",
  "s",
]);

/** Resolve against a base, drop the fragment and tracking parameters. Returns null for non-http(s). */
export function cleanUrl(raw: string, base?: string): string | null {
  let u: URL;
  try {
    u = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  for (const key of [...u.searchParams.keys()]) {
    const k = key.toLowerCase();
    if (k.startsWith("utm_") || TRACKING_PARAMS.has(k)) u.searchParams.delete(key);
  }
  u.hostname = u.hostname.toLowerCase();
  return u.toString();
}

function safeDecode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // a stray "%" is legal in the wild
  }
}

/** De-duplication key: host without www, path without trailing slash or index file, sorted query. */
export function urlKey(raw: string): string {
  const cleaned = cleanUrl(raw);
  if (!cleaned) return raw.trim().toLowerCase();
  const u = new URL(cleaned);
  const host = u.hostname.replace(/^www\./, "");
  let p = safeDecode(u.pathname).replace(/\/index\.(html?|php)$/i, "/").replace(/\/+$/, "");
  if (p === "") p = "/";
  const params = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  const q = params.length ? "?" + params.map(([k, v]) => `${k}=${v}`).join("&") : "";
  return `${host}${p}${q}`.toLowerCase();
}

export function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}
