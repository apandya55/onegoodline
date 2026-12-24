import { eq } from "drizzle-orm";
import { getDb, schema, one } from "@/db";
import { readsEverything } from "@/lib/access";
import { coverShape } from "@/lib/cover-shape";
import { domainLabel } from "@/lib/domains";
import { licenseOf, saysShared, type License } from "@/lib/license";
import { fromBuffer } from "@/lib/vector";

export interface EssayView {
  id: number;
  title: string;
  author: string | null;
  sourceName: string;
  siteUrl: string | null;
  url: string;
  domain: string;
  domainLabel: string;
  readMinutes: number;
  wordCount: number;
  publishedAt: number | null;
  excerpt: string;
  /** Empty when this reader gets a preview. */
  contentHtml: string;
  full: boolean;
  license: License | null;
  /** The numbers its cover line is drawn from. */
  shape: number[];
}

/** The text itself is included only for a reader who may have all of it: see lib/access.ts. */
export async function loadEssay(id: number, userId: string | null = null): Promise<EssayView | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const row = await one(getDb()
      .select({
        id: schema.essays.id,
        title: schema.essays.title,
        author: schema.essays.author,
        sourceName: schema.sources.name,
        siteUrl: schema.sources.siteUrl,
        feedUrl: schema.sources.feedUrl,
        url: schema.essays.url,
        domain: schema.essays.domain,
        readMinutes: schema.essays.readMinutes,
        wordCount: schema.essays.wordCount,
        publishedAt: schema.essays.publishedAt,
        excerpt: schema.essays.excerpt,
        contentHtml: schema.essays.contentHtml,
        embedding: schema.essays.embedding,
        saysShared,
      })
      .from(schema.essays)
      .innerJoin(schema.sources, eq(schema.sources.id, schema.essays.sourceId))
      .where(eq(schema.essays.id, id)));
  if (!row) return null;
  const { embedding, feedUrl: _f, saysShared: _s, ...essay } = row;
  const license = licenseOf(row);
  const full = !!license || (await readsEverything(userId));
  return { ...essay, contentHtml: full ? row.contentHtml : "", full, license, domainLabel: domainLabel(row.domain), shape: coverShape(fromBuffer(embedding)) };
}
