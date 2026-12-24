import { eq } from "drizzle-orm";
import { getDb, schema, one } from "@/db";
import { intParam, json, notFound, route } from "@/lib/api";
import { readsEverything } from "@/lib/access";
import { domainLabel } from "@/lib/domains";
import { highlightsFor, notesFor } from "@/lib/ideas";
import { licenseOf, saysShared } from "@/lib/license";
import { getInteraction } from "@/lib/reading";

/** An essay for the reader: the text when they may have it, and personal state only for its owner. */
export const GET = route<{ id: string }>(async ({ params, user }) => {
  const id = intParam(params.id);
  const row = await one(getDb()
      .select({
        id: schema.essays.id,
        title: schema.essays.title,
        author: schema.essays.author,
        url: schema.essays.url,
        domain: schema.essays.domain,
        readMinutes: schema.essays.readMinutes,
        wordCount: schema.essays.wordCount,
        publishedAt: schema.essays.publishedAt,
        excerpt: schema.essays.excerpt,
        contentHtml: schema.essays.contentHtml,
        embeddingModel: schema.essays.embeddingModel,
        embeddingBytes: schema.essays.embedding,
        sourceName: schema.sources.name,
        siteUrl: schema.sources.siteUrl,
        feedUrl: schema.sources.feedUrl,
        saysShared,
      })
      .from(schema.essays)
      .innerJoin(schema.sources, eq(schema.sources.id, schema.essays.sourceId))
      .where(eq(schema.essays.id, id)));
  if (!row) throw notFound("Essay not found");
  const { embeddingBytes, feedUrl: _f, saysShared: _s, ...essay } = row;
  const full = !!licenseOf(row) || (await readsEverything(user?.id));
  return json({
    essay: { ...essay, contentHtml: full ? essay.contentHtml : "", full, domainLabel: domainLabel(essay.domain), embeddingDims: embeddingBytes.byteLength / 4 },
    state: user ? await getInteraction(user.id, id) : null,
    highlights: user ? await highlightsFor(user.id, id) : [],
    notes: user ? await notesFor(user.id, id) : [],
  });
});
