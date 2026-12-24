import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, one, schema } from "@/db";
import { invalidateCorpus } from "@/lib/corpus";
import { licenseOf, saysShared } from "@/lib/license";

/**
 * Supabase's free plan allows a 500 MB database. This limits the essays and passages themselves; indexes, row
 * overhead and everything else add about an eighth on top, which leaves room for what readers write.
 */
export const LIBRARY_BYTES = 350 * 1024 * 1024;

const e = schema.essays;
const c = schema.essayChunks;

/** No reader has opened, saved, kept, noted or highlighted it. */
const untouched = sql.join(
  [schema.interactions, schema.highlights, schema.notes, schema.days].map((t) => sql`not exists (select 1 from ${t} where ${t.essayId} = ${e.id})`),
  sql` and `,
);

const essayBytes = sql`pg_column_size(${e.contentHtml}) + pg_column_size(${e.contentText}) + pg_column_size(${e.embedding})`;
const chunkBytes = sql`pg_column_size(${c.text}) + pg_column_size(${c.embedding})`;

/**
 * What the library takes up. Counted from the rows themselves, because Postgres keeps the space of deleted rows
 * to use again, so the database's size does not go down after a trim.
 */
export async function libraryBytes(): Promise<number> {
  const row = await one(getDb()
    .select({ n: sql<number>`(coalesce((select sum(${essayBytes}) from ${e}), 0) + coalesce((select sum(${chunkBytes}) from ${c}), 0))::float8` })
    .from(sql`(select 1) as here`));
  return row?.n ?? 0;
}

/**
 * Makes room by removing essays that are only previews on a public site and that nobody has touched, oldest first.
 * Each is remembered as trimmed, so a later sync doesn't fetch it again.
 */
export async function trimLibrary(limit = LIBRARY_BYTES): Promise<{ removed: number; over: number }> {
  let over = (await libraryBytes()) - limit;
  if (over <= 0) return { removed: 0, over: 0 };
  const db = getDb();
  const oldest = await db
    .select({
      id: e.id,
      url: e.url,
      author: e.author,
      feedUrl: schema.sources.feedUrl,
      saysShared,
      bytes: sql<number>`(${essayBytes} + coalesce((select sum(${chunkBytes}) from ${c} where ${c.essayId} = ${e.id}), 0))::int`,
    })
    .from(e)
    .innerJoin(schema.sources, eq(schema.sources.id, e.sourceId))
    .where(untouched)
    .orderBy(sql`coalesce(${e.publishedAt}, ${e.ingestedAt})`, e.id);

  const bytes = new Map<number, number>();
  let planned = 0;
  for (const row of oldest) {
    if (planned >= over) break;
    if (licenseOf(row)) continue;
    bytes.set(row.id, row.bytes);
    planned += row.bytes;
  }

  const ids = [...bytes.keys()];
  let removed = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    await db.transaction(async (tx) => {
      // Locked first, so a reader who opens one of these meanwhile is seen by the delete that follows.
      await tx.select({ id: e.id }).from(e).where(inArray(e.id, batch)).for("update");
      const gone = await tx.delete(e).where(and(inArray(e.id, batch), untouched)).returning({ id: e.id, urlKey: e.urlKey, sourceId: e.sourceId, url: e.url, title: e.title });
      if (!gone.length) return;
      await tx
        .insert(schema.skippedItems)
        .values(gone.map(({ id: _id, ...g }) => ({ ...g, reason: "trimmed", checkedAt: Date.now() })))
        .onConflictDoUpdate({ target: schema.skippedItems.urlKey, set: { reason: "trimmed" } });
      removed += gone.length;
      for (const g of gone) over -= bytes.get(g.id) ?? 0;
    });
  }
  if (removed) {
    // So the space is used again by the next essays instead of the database growing.
    await db.execute(sql`vacuum ${e}`);
    await db.execute(sql`vacuum ${c}`);
    invalidateCorpus();
  }
  return { removed, over: Math.max(0, over) };
}
