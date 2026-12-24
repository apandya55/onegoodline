import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { precleanDom } from "./sanitize";
import { cleanUrl } from "./url";

export interface ExtractedPage {
  title: string | null;
  byline: string | null;
  siteName: string | null;
  contentHtml: string;
  excerpt: string | null;
  canonicalUrl: string | null;
  publishedAt: number | null;
  /** Whole-page text, for paywall detection (Readability often drops the paywall box itself). */
  pageText: string;
}

function meta(doc: Document, ...names: string[]): string | null {
  for (const n of names) {
    const el = doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`);
    const v = el?.getAttribute("content")?.trim();
    if (v) return v;
  }
  return null;
}

function parseDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

/** Notes often sit folded away outside the article, where Readability leaves them behind. Puts back the ones the text points to. */
function withNotes(content: string, notes: Map<string, string>): string {
  const linked = new Set([...content.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]));
  const missing = [...linked].filter((id) => notes.has(id) && !content.includes(`id="${id}"`));
  return missing.length ? `${content}<h3>Notes</h3><ol>${missing.map((id) => notes.get(id)).join("")}</ol>` : content;
}

/** Fetched page → main article HTML via Mozilla Readability on a linkedom DOM. */
export function extractFromPage(html: string, pageUrl: string): ExtractedPage | null {
  // Postgres can't store a null character, and a few pages have one.
  const { document } = parseHTML(html.replace(/\0|&#(?:0+|x0+);/gi, ""));
  // Visible text only: inline JSON config blobs often contain paywall copy for modals never shown.
  for (const el of Array.from(document.querySelectorAll("script,style,template"))) el.remove();
  const pageText = (document.body?.textContent ?? "").replace(/\s+/g, " ");

  const canonicalRaw = document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? meta(document, "og:url");
  const canonicalUrl = canonicalRaw ? cleanUrl(canonicalRaw, pageUrl) : null;
  const ogTitle = meta(document, "og:title", "twitter:title");
  const metaAuthor = meta(document, "author", "article:author", "parsely-author", "sailthru.author", "citation_author");
  const printedAuthor = document.querySelector('.byline, [rel="author"], [itemprop="author"]')?.textContent ?? null;
  const siteName = meta(document, "og:site_name", "application-name");
  const description = meta(document, "og:description", "description", "twitter:description");
  const published = parseDate(
    meta(document, "article:published_time", "og:article:published_time", "date", "DC.date.issued", "citation_publication_date"),
  );

  precleanDom((document.body ?? document.documentElement) as unknown as ParentNode & Node, pageUrl);
  const notes = new Map(Array.from(document.querySelectorAll("li[id]")).map((li) => [li.id, li.outerHTML]));
  const article = new Readability(document as unknown as Document, { charThreshold: 400, keepClasses: true }).parse();
  if (!article?.content) return null;

  return {
    title: ogTitle ?? article.title ?? null,
    byline: article.byline ?? (metaAuthor && !/^https?:/.test(metaAuthor) ? metaAuthor : printedAuthor),
    siteName: siteName ?? article.siteName ?? null,
    contentHtml: withNotes(article.content, notes),
    excerpt: description ?? article.excerpt ?? null,
    canonicalUrl,
    publishedAt: published ?? parseDate(article.publishedTime),
    pageText,
  };
}
