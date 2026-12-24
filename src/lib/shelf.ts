import { and, desc, eq } from "drizzle-orm";
import { getDb, schema, one } from "@/db";
import { getCorpus } from "@/lib/corpus";
import { domainLabel } from "@/lib/domains";

export interface ShelfEntry {
  /** The numbers its cover is drawn from. */
  shape: number[];
  essayId: number;
  title: string;
  author: string | null;
  sourceName: string;
  domain: string;
  domainLabel: string;
  readMinutes: number;
  excerpt: string;
  sparkedAt: number;
  /** The reader's own public takeaways on this essay. */
  takeaways: Array<{ id: number; body: string }>;
}

export interface Shelf {
  name: string;
  handle: string;
  bio: string | null;
  joinedAt: number;
  /** Most common domains among the public entries (never from private reading). */
  topDomains: Array<{ label: string; count: number }>;
  entries: ShelfEntry[];
  /** Public notes not attached to a shelved essay. */
  looseNotes: Array<{ id: number; body: string; essayId: number | null; essayTitle: string | null }>;
  /** False only in the owner's own preview of a shelf they haven't published. */
  published: boolean;
}

/** A public shelf exposes only rows the reader explicitly marked public. Nothing else leaves. */
export async function getShelf(handle: string, viewerId: string | null = null): Promise<Shelf | null> {
  const db = getDb();
  const u = await one(db.select().from(schema.user).where(eq(schema.user.handle, handle.toLowerCase())));
  // Privacy-first: a shelf exists publicly only once its owner turns it on.
  if (!u || (!u.isPublicShelf && u.id !== viewerId)) return null;

  const shelved = await db
      .select({
        essayId: schema.essays.id,
        title: schema.essays.title,
        author: schema.essays.author,
        sourceName: schema.sources.name,
        domain: schema.essays.domain,
        readMinutes: schema.essays.readMinutes,
        excerpt: schema.essays.excerpt,
        ratedAt: schema.interactions.ratedAt,
        updatedAt: schema.interactions.updatedAt,
      })
      .from(schema.interactions)
      .innerJoin(schema.essays, eq(schema.essays.id, schema.interactions.essayId))
      .innerJoin(schema.sources, eq(schema.sources.id, schema.essays.sourceId))
      .where(and(eq(schema.interactions.userId, u.id), eq(schema.interactions.isPublic, true), eq(schema.interactions.reaction, "sparked")))
      .orderBy(desc(schema.interactions.ratedAt));

  const publicNotes = await db
      .select({ id: schema.notes.id, body: schema.notes.body, essayId: schema.notes.essayId, essayTitle: schema.essays.title })
      .from(schema.notes)
      .leftJoin(schema.essays, eq(schema.essays.id, schema.notes.essayId))
      .where(and(eq(schema.notes.userId, u.id), eq(schema.notes.isPublic, true)))
      .orderBy(desc(schema.notes.createdAt));

  const corpus = await getCorpus();
  const shelvedIds = new Set(shelved.map((s) => s.essayId));
  const domainCounts = new Map<string, number>();
  for (const s of shelved) domainCounts.set(s.domain, (domainCounts.get(s.domain) ?? 0) + 1);
  return {
    topDomains: [...domainCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([d, count]) => ({ label: domainLabel(d), count })),
    published: u.isPublicShelf,
    name: u.name,
    handle: u.handle,
    bio: u.bio,
    joinedAt: u.createdAt.getTime(),
    entries: shelved.map((s) => ({
      shape: corpus.essays[corpus.index.get(s.essayId) ?? -1]?.shape ?? [],
      essayId: s.essayId,
      title: s.title,
      author: s.author,
      sourceName: s.sourceName,
      domain: s.domain,
      domainLabel: domainLabel(s.domain),
      readMinutes: s.readMinutes,
      excerpt: s.excerpt,
      sparkedAt: s.ratedAt ?? s.updatedAt,
      takeaways: publicNotes.filter((n) => n.essayId === s.essayId).map((n) => ({ id: n.id, body: n.body })),
    })),
    looseNotes: publicNotes.filter((n) => n.essayId === null || !shelvedIds.has(n.essayId)),
  };
}

/** A note shown on a share link: only if it is public. `shelf` is the author's shelf address, if they publish one. */
export async function getPublicNote(noteId: number, essayId: number) {
  if (!Number.isInteger(noteId) || noteId <= 0) return null;
  const row = await one(getDb()
        .select({ id: schema.notes.id, body: schema.notes.body, authorName: schema.user.name, handle: schema.user.handle, isPublicShelf: schema.user.isPublicShelf })
        .from(schema.notes)
        .innerJoin(schema.user, eq(schema.user.id, schema.notes.userId))
        .where(and(eq(schema.notes.id, noteId), eq(schema.notes.essayId, essayId), eq(schema.notes.isPublic, true))));
  if (!row) return null;
  return { id: row.id, body: row.body, authorName: row.authorName, shelf: row.isPublicShelf ? row.handle : null };
}
export type PublicNote = NonNullable<ReturnType<typeof getPublicNote>>;
