import Parser from "rss-parser";
import type { Source, SourceConfig } from "@/db/schema";
import { fetchText, PAGE_MAX_BYTES } from "./fetch";
import { cleanUrl } from "./url";

export interface FeedEntry {
  link: string;
  title: string | null;
  author: string | null;
  publishedAt: number | null;
  /** Full HTML when the feed carries it (content:encoded / atom content). */
  contentHtml: string | null;
  hasAudio: boolean;
}

export interface FeedReadResult {
  title: string | null;
  siteUrl: string | null;
  entries: FeedEntry[];
}

type Item = Parser.Item & {
  "content:encoded"?: string;
  contentEncoded?: string;
  "dc:creator"?: string;
  author?: string;
  enclosure?: { url?: string; type?: string };
};

const parser: Parser<Record<string, unknown>, Item> = new Parser({
  customFields: { item: [["content:encoded", "contentEncoded"], ["dc:creator", "dc:creator"]] },
});

function dateOf(value?: string): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

/** Curated seed feeds may be large full-text archives (Dan Luu's carries every post). */
export const SEED_FEED_MAX_BYTES = 25 * 1024 * 1024;

export async function readFeed(feedUrl: string, maxBytes = PAGE_MAX_BYTES): Promise<FeedReadResult> {
  const res = await fetchText(feedUrl, {
    accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
    maxBytes,
  });
  if (!res.ok) throw new Error(`Feed returned HTTP ${res.status}`);
  return parseFeed(res.text, res.url);
}

/** RSS and Atom by content, whatever content type the server claims. */
export function looksLikeFeed(text: string): boolean {
  return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<\?xml-stylesheet[^>]*>\s*)*<(rss|feed|rdf:RDF)[\s>]/i.test(text.slice(0, 4000));
}

export async function parseFeed(text: string, url: string): Promise<FeedReadResult> {
  if (/^\s*<!doctype html|^\s*<html/i.test(text)) throw new Error("Feed URL returned an HTML page, not a feed");
  const feed = await parser.parseString(text);
  const entries: FeedEntry[] = [];
  for (const item of feed.items ?? []) {
    const link = item.link ? cleanUrl(item.link, url) : null;
    if (!link) continue;
    const content = item.contentEncoded ?? item["content:encoded"] ?? item.content ?? null;
    entries.push({
      link,
      title: item.title?.trim() || null,
      author: (item.creator ?? item["dc:creator"] ?? item.author ?? null) || null,
      publishedAt: dateOf(item.isoDate ?? item.pubDate),
      contentHtml: content && content.length > 200 ? content : null,
      hasAudio: !!item.enclosure?.type?.startsWith("audio"),
    });
  }
  return { title: feed.title ?? null, siteUrl: feed.link ?? null, entries };
}

/** Van der Corput order: a progressive, even spread over an archive, deterministic. */
export function spreadOrder(n: number): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (let k = 0; out.length < n && k < n * 8; k++) {
    let x = 0;
    let f = 0.5;
    for (let i = k; i > 0; i >>= 1) {
      if (i & 1) x += f;
      f /= 2;
    }
    const idx = Math.min(n - 1, Math.floor(x * n));
    if (!seen.has(idx)) {
      seen.add(idx);
      out.push(idx);
    }
  }
  for (let i = 0; i < n; i++) if (!seen.has(i)) out.push(i);
  return out;
}

/** Sitemap source: list article URLs, newest first or spread across the archive. */
export async function readSitemap(sitemapUrl: string, cfg: SourceConfig = {}): Promise<FeedReadResult> {
  const res = await fetchText(sitemapUrl, { accept: "application/xml,text/xml;q=0.9,*/*;q=0.5", maxBytes: 25 * 1024 * 1024 });
  if (!res.ok) throw new Error(`Sitemap returned HTTP ${res.status}`);
  const include = cfg.include ? new RegExp(cfg.include) : null;
  const urls: Array<{ loc: string; lastmod: number | null }> = [];
  for (const m of res.text.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/.exec(m[1])?.[1];
    if (!loc) continue;
    const clean = cleanUrl(loc.replace(/&amp;/g, "&"));
    if (!clean || (include && !include.test(clean))) continue;
    urls.push({ loc: clean, lastmod: dateOf(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/.exec(m[1])?.[1]) });
  }
  let ordered: typeof urls;
  if (cfg.sample === "spread") {
    const chronological = [...urls].sort((a, b) => (a.lastmod ?? 0) - (b.lastmod ?? 0));
    ordered = spreadOrder(chronological.length).map((i) => chronological[i]);
  } else {
    ordered = [...urls].sort((a, b) => (b.lastmod ?? 0) - (a.lastmod ?? 0));
  }
  return {
    title: null,
    siteUrl: null,
    entries: ordered.map((u) => ({ link: u.loc, title: null, author: null, publishedAt: u.lastmod, contentHtml: null, hasAudio: false })),
  };
}

export function readSource(source: Pick<Source, "kind" | "feedUrl" | "config" | "isSeed">): Promise<FeedReadResult> {
  return source.kind === "sitemap" ? readSitemap(source.feedUrl, source.config ?? {}) : readFeed(source.feedUrl, source.isSeed ? SEED_FEED_MAX_BYTES : PAGE_MAX_BYTES);
}
