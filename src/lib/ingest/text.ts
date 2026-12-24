const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’.\-]*/gu;

export function countWords(text: string): number {
  return text.match(WORD)?.length ?? 0;
}

/** The product spec: max(1, round(words / 230)). */
export function readMinutes(words: number): number {
  return Math.max(1, Math.round(words / 230));
}

export function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  mdash: "—",
  ndash: "–",
  hellip: "…",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** Lowercase, strip accents and punctuation: used to catch the same essay under two URLs. */
export function normalizeTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Clean a display title: decode entities, remove markdown emphasis that some
 * feeds leak (*Alpine Architektur*), and strip a trailing " | Site Name".
 */
export function cleanTitle(raw: string, siteNames: Array<string | null | undefined> = []): string {
  let t = collapse(decodeEntities(raw.replace(/<[^>]+>/g, "")));
  t = t.replace(/(^|[\s(“"'])[*_]{1,2}([^*_]+?)[*_]{1,2}(?=$|[\s).,:;!?”"'])/g, "$1$2");
  const names = siteNames.filter(Boolean).map((s) => normalizeTitle(String(s)));
  const m = /^(.{12,}?)\s+[|–—\-·:]\s+([^|–—]{2,60})$/.exec(t);
  if (m) {
    const tail = normalizeTitle(m[2]);
    if (names.some((n) => n && (tail.includes(n) || n.includes(tail)))) t = m[1];
  }
  return t.trim();
}

/** "By \n Claire L. Evans \n December 14, 2026" → "Claire L. Evans". */
export function cleanByline(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let b = collapse(decodeEntities(raw));
  b = b.replace(/^(written\s+)?by[:\s]+/i, "");
  // RSS asks for "address (Name)". The name is all a reader needs, and the address isn't ours to print.
  b = b.replace(/^\S+@\S+\s*\((.+)\)$/, "$1");
  if (/^\S+@\S+$/.test(b)) return null;
  b = b.replace(
    /\s*[,|·•–—-]?\s*(posted\s+on\s+)?((jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{4}|\d{4}-\d{2}-\d{2}).*$/i,
    "",
  );
  b = b.replace(/^text by\s+/i, "").replace(/\s*\|.*$/, "").trim();
  if (b.length < 3 || b.length > 90) return null;
  if (/^(admin|administrator|editors?|staff|guest|unknown)$/i.test(b)) return null;
  if (/https?:\/\//.test(b)) return null;
  return b;
}

const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** First two sentences of the first substantial paragraph, capped at ~320 characters. */
export function makeExcerpt(blocks: string[], fallback = ""): string {
  const para =
    blocks.find((b) => countWords(b) >= 25 && !/^(by |posted |share|subscribe|image:|photo:|credit:)/i.test(b)) ??
    blocks.find((b) => countWords(b) >= 10) ??
    fallback;
  const sentences: string[] = [];
  for (const { segment } of segmenter.segment(collapse(para))) {
    const s = segment.trim();
    if (!s) continue;
    sentences.push(s);
    if (sentences.length === 2) break;
  }
  let out = sentences.join(" ");
  if (out.length > 320) {
    out = out.slice(0, 317).replace(/\s+\S*$/, "") + "…";
  }
  return out;
}
