import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { getDb, one, returned, schema } from "@/db";
import { CLASSICS_FEED } from "@/lib/license";
import { storeEssay } from "./pipeline";
import { finalizeArticleHtml } from "./sanitize";
import { countWords, normalizeTitle } from "./text";

interface Classic {
  title: string;
  author: string;
  year: number;
  /** Project Gutenberg's number for the book it is in. */
  book: number;
  domain: string;
  paragraphs: string[];
}

const slug = (title: string) => title.normalize("NFKD").toLowerCase().replace(/æ/g, "ae").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Puts the public-domain essays in content/classics.json into the library. Safe to repeat. */
export async function addClassics(): Promise<number> {
  const db = getDb();
  const now = Date.now();
  const source =
    (await one(db.select().from(schema.sources).where(eq(schema.sources.feedUrl, CLASSICS_FEED)))) ??
    (await returned(
      db
        .insert(schema.sources)
        .values({ name: "Classic essays", siteUrl: "https://www.gutenberg.org", feedUrl: CLASSICS_FEED, kind: "manual", domain: "auto", isSeed: true, lastSyncedAt: now, createdAt: now })
        .returning(),
    ));
  const list = JSON.parse(fs.readFileSync(path.join(process.cwd(), "content/classics.json"), "utf8")) as Classic[];
  let added = 0;
  for (const c of list) {
    const key = `gutenberg.org/ebooks/${c.book}#${slug(c.title)}`;
    if (await one(db.select({ id: schema.essays.id }).from(schema.essays).where(and(eq(schema.essays.sourceId, source.id), eq(schema.essays.urlKey, key))))) continue;
    const url = `https://www.gutenberg.org/ebooks/${c.book}`;
    const clean = finalizeArticleHtml(c.paragraphs.map((p) => `<p>${p}</p>`).join("\n"), url, c.title);
    await storeEssay(
      source,
      { url, title: c.title, author: c.author, html: clean.html, text: clean.text, blocks: clean.blocks, wordCount: countWords(clean.text), publishedAt: Date.UTC(c.year, 0, 1) },
      { key, normTitle: normalizeTitle(c.title), domain: c.domain },
    );
    added++;
  }
  return added;
}
