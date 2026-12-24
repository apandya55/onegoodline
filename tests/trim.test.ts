import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb, returned, schema } from "@/db";
import { processEntry } from "@/lib/ingest/pipeline";
import { libraryBytes, trimLibrary } from "@/lib/ingest/trim";
import { CLASSICS_FEED, licenseOf, saysShared } from "@/lib/license";
import { signUp } from "./helpers";

const { essays, essayChunks, skippedItems, sources } = schema;

describe("keeping the library under its size limit", () => {
  it("removes only untouched previews, oldest first, and never fetches them again", async () => {
    const db = getDb();
    const { user } = await signUp("trimmer");
    const rows0 = await db.select({ essay: essays, feedUrl: sources.feedUrl, saysShared }).from(essays).innerJoin(sources, eq(sources.id, essays.sourceId)).orderBy(essays.id);
    const previews = rows0.filter((r) => !licenseOf({ ...r.essay, feedUrl: r.feedUrl, saysShared: r.saysShared })).slice(0, 8).map((r) => r.essay);
    const [opened, highlighted, noted, kept, licensed, first, second, newest] = previews.map((p) => p.id);
    // Oldest first, in that order, ahead of everything else in the library.
    for (const [i, p] of previews.entries()) await db.update(essays).set({ publishedAt: i + 1 }).where(eq(essays.id, p.id));

    const now = Date.now();
    await db.insert(schema.interactions).values({ userId: user.id, essayId: opened, createdAt: now, updatedAt: now });
    await db.insert(schema.highlights).values({ userId: user.id, essayId: highlighted, quote: "a line", startOffset: 0, endOffset: 6, embedding: previews[1].embedding, embeddingModel: "test", createdAt: now, updatedAt: now });
    await db.insert(schema.notes).values({ userId: user.id, essayId: noted, body: "a note", embedding: previews[2].embedding, embeddingModel: "test", createdAt: now, updatedAt: now });
    await db.insert(schema.days).values({ userId: user.id, day: "2026-12-01", essayId: kept, createdAt: now });
    const classics = await returned(db.insert(sources).values({ name: "Classic essays", siteUrl: "https://www.gutenberg.org", feedUrl: CLASSICS_FEED, kind: "manual", domain: "auto", createdAt: now }).returning());
    await db.update(essays).set({ sourceId: classics.id, url: "https://www.gutenberg.org/ebooks/1" }).where(eq(essays.id, licensed));

    const left = async (ids: number[]) => (await db.select({ id: essays.id }).from(essays).where(inArray(essays.id, ids))).map((r) => r.id).sort((a, b) => a - b);
    const size = await libraryBytes();
    expect(await trimLibrary(size)).toEqual({ removed: 0, over: 0 });

    // One byte too many: the oldest essay that may go, and no other.
    expect(await trimLibrary(size - 1)).toEqual({ removed: 1, over: 0 });
    expect(await left(previews.map((p) => p.id))).toEqual([opened, highlighted, noted, kept, licensed, second, newest].sort((a, b) => a - b));
    expect(await db.select().from(essayChunks).where(eq(essayChunks.essayId, first))).toEqual([]);
    expect(await libraryBytes()).toBeLessThan(size);

    // No room at all: every other preview goes, and it says what is still over.
    const all = await trimLibrary(0);
    expect(all.over).toBeGreaterThan(0);
    const remaining = await db.select({ id: essays.id, url: essays.url, author: essays.author, feedUrl: sources.feedUrl, saysShared }).from(essays).innerJoin(sources, eq(sources.id, essays.sourceId));
    const unlicensed = remaining.filter((r) => !licenseOf(r)).map((r) => r.id);
    expect(unlicensed.sort((a, b) => a - b)).toEqual([opened, highlighted, noted, kept].sort((a, b) => a - b));
    expect(remaining.map((r) => r.id)).toContain(licensed);

    // Long after the usual month, the sync still leaves a trimmed essay alone.
    const gone = previews.find((p) => p.id === first)!;
    await db.update(skippedItems).set({ checkedAt: 0 });
    const rows = await db.select().from(skippedItems);
    const known = { urlKeys: new Set<string>(), titles: new Set<string>(), skipped: new Map(rows.map((r) => [r.urlKey, { reason: r.reason, checkedAt: r.checkedAt }])) };
    const [source] = await db.select().from(sources).where(eq(sources.id, gone.sourceId));
    const entry = { link: gone.url, title: gone.title, author: null, publishedAt: null, contentHtml: null, hasAudio: false };
    expect(known.skipped.get(gone.urlKey)?.reason).toBe("trimmed");
    expect(await processEntry(source, entry, known)).toEqual({ status: "skipped" });
  });
});
