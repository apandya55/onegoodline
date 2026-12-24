/** Where to go after signing in. Browsers read "/\host" and "/<tab>/host" as another site, so the address is parsed the way they do. */
export function safeNext(raw: string | null): string {
  const here = "http://here.invalid";
  if (!raw?.startsWith("/") || !URL.canParse(raw, here)) return "/";
  const { origin, pathname, search, hash } = new URL(raw, here);
  return origin === here && !pathname.startsWith("//") ? pathname + search + hash : "/";
}
