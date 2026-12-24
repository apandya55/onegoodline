/**
 * Shared display formatting helpers used across feeds, reader, history, shelves, and OG cards.
 */

const numberFmt = new Intl.NumberFormat("en");

export function formatCount(n: number): string {
  return numberFmt.format(n);
}

/**
 * Formats "Author, Publication" while avoiding case-insensitive duplicates
 * such as "visakan veerasamy, Visakan Veerasamy".
 */
export function formatByline(author: string | null | undefined, sourceName: string): string {
  const a = author?.trim();
  const s = sourceName.trim();
  if (!a) return s;
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (norm(a) === norm(s)) return s;
  return `${a}, ${s}`;
}

/** Returns only the author prefix ("Author, ") when distinct from the publication name. */
export function distinctAuthor(author: string | null | undefined, sourceName: string): string | null {
  const a = author?.trim();
  if (!a) return null;
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return norm(a) === norm(sourceName.trim()) ? null : a;
}
