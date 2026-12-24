import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema, one, returned } from "@/db";
import type { Highlight, Note, NoteKind } from "@/db/schema";
import { getBrief } from "@/lib/briefs";
import { assertOwner } from "@/lib/api";
import { readsEverything } from "@/lib/access";
import { HttpError, notFound } from "@/lib/errors";
import type { SessionUser } from "@/lib/auth";
import { getCorpus, type Corpus } from "@/lib/corpus";
import { embedOne, getEmbedder } from "@/lib/embeddings";
import { domainLabel } from "@/lib/domains";
import { ideaLinks, loadIdeas } from "@/lib/collisions";
import { reopenDay } from "@/lib/day";
import { dot, toBuffer } from "@/lib/vector";

function essayMeta(corpus: Corpus, essayId: number | null) {
  const i = essayId === null ? undefined : corpus.index.get(essayId);
  if (i === undefined) return null;
  const e = corpus.essays[i];
  return { id: e.id, title: e.title, author: e.author, sourceName: e.sourceName, url: e.url, domain: e.domain, domainLabel: domainLabel(e.domain) };
}

async function requireEssay(essayId: number) {
  const row = await one(getDb().select({ id: schema.essays.id }).from(schema.essays).where(eq(schema.essays.id, essayId)));
  if (!row) throw notFound("Essay not found");
}

/** Keeps one account from filling a small shared database. */
const KEPT_MAX = 3000;

async function requireRoom(userId: string) {
  const count = (t: typeof schema.highlights | typeof schema.notes) => one(getDb().select({ n: sql<number>`count(*)::int` }).from(t).where(eq(t.userId, userId)));
  const [h, n] = await Promise.all([count(schema.highlights), count(schema.notes)]);
  if ((h?.n ?? 0) + (n?.n ?? 0) >= KEPT_MAX) throw new HttpError(400, "An account holds up to 3,000 lines and notes, and yours is full. Delete some to add more.");
}

/* ───────────────────────────── highlights ───────────────────────────── */

export interface HighlightInput {
  essayId: number;
  quote: string;
  note?: string | null;
  startOffset: number;
  endOffset: number;
  prefix?: string;
  suffix?: string;
}

function highlightText(quote: string, note: string | null | undefined): string {
  return note ? `${quote}\n\n${note}` : quote;
}

/** Longest line that can be pasted in from an essay the reader only has a preview of. */
export const PASTE_MAX = 600;

/** `keptAt` is for a line a visitor kept before signing in. The browser may send it twice, so it is stored once. */
export async function createHighlight(user: SessionUser, input: HighlightInput, keptAt?: number): Promise<Highlight> {
  await requireEssay(input.essayId);
  if (input.quote.length > PASTE_MAX) {
    const corpus = await getCorpus();
    const i = corpus.index.get(input.essayId);
    if ((i === undefined || !corpus.essays[i].open) && !(await readsEverything(user.id))) throw new HttpError(400, `Keep it to a line or two: ${PASTE_MAX} characters at most`);
  }
  if (keptAt) {
    const h = schema.highlights;
    const stored = await one(getDb().select().from(h).where(and(eq(h.userId, user.id), eq(h.essayId, input.essayId), eq(h.quote, input.quote), eq(h.createdAt, keptAt))));
    if (stored) return stored;
  }
  await requireRoom(user.id);
  const vec = await embedOne(highlightText(input.quote, input.note));
  const now = keptAt ?? Date.now();
  return await returned(getDb()
      .insert(schema.highlights)
      .values({
        userId: user.id,
        essayId: input.essayId,
        quote: input.quote,
        note: input.note?.trim() || null,
        startOffset: input.startOffset,
        endOffset: input.endOffset,
        prefix: input.prefix ?? "",
        suffix: input.suffix ?? "",
        embedding: toBuffer(vec),
        embeddingModel: getEmbedder().id,
        createdAt: now,
        updatedAt: now,
      })
      .returning());
}

async function ownedHighlight(user: SessionUser, id: number): Promise<Highlight> {
  const row = await one(getDb().select().from(schema.highlights).where(eq(schema.highlights.id, id)));
  if (!row) throw notFound("Highlight not found");
  assertOwner(user, row.userId);
  return row;
}

export async function updateHighlightNote(user: SessionUser, id: number, note: string | null): Promise<Highlight> {
  const row = await ownedHighlight(user, id);
  const vec = await embedOne(highlightText(row.quote, note));
  return await returned(getDb()
      .update(schema.highlights)
      .set({ note: note?.trim() || null, embedding: toBuffer(vec), updatedAt: Date.now() })
      .where(eq(schema.highlights.id, id))
      .returning());
}

export async function deleteHighlight(user: SessionUser, id: number, tz: string | null): Promise<void> {
  await ownedHighlight(user, id);
  await reopenDay(user.id, tz, { highlightId: id });
  await getDb().delete(schema.highlights).where(eq(schema.highlights.id, id));
}

export async function highlightsFor(userId: string, essayId: number) {
  return await getDb()
      .select({
        id: schema.highlights.id,
        quote: schema.highlights.quote,
        note: schema.highlights.note,
        startOffset: schema.highlights.startOffset,
        endOffset: schema.highlights.endOffset,
        prefix: schema.highlights.prefix,
        suffix: schema.highlights.suffix,
        createdAt: schema.highlights.createdAt,
      })
      .from(schema.highlights)
      .where(and(eq(schema.highlights.userId, userId), eq(schema.highlights.essayId, essayId)))
      .orderBy(schema.highlights.startOffset);
}

/* ───────────────────────────── notes ───────────────────────────── */

export async function createNote(user: SessionUser, input: { essayId: number | null; briefId?: number | null; body: string; kind?: NoteKind; isPublic?: boolean }): Promise<Note> {
  if (input.essayId !== null) await requireEssay(input.essayId);
  if (input.briefId) await getBrief(user.id, input.briefId); // theirs, or 404
  await requireRoom(user.id);
  const body = input.body.trim();
  const vec = await embedOne(body);
  const now = Date.now();
  return await returned(getDb()
      .insert(schema.notes)
      .values({
        userId: user.id,
        essayId: input.essayId,
        briefId: input.briefId ?? null,
      kind: input.kind ?? "spark",
        body,
        isPublic: input.isPublic ?? false,
        embedding: toBuffer(vec),
        embeddingModel: getEmbedder().id,
        createdAt: now,
        updatedAt: now,
      })
      .returning());
}

async function ownedNote(user: SessionUser, id: number): Promise<Note> {
  const row = await one(getDb().select().from(schema.notes).where(eq(schema.notes.id, id)));
  if (!row) throw notFound("Note not found");
  assertOwner(user, row.userId);
  return row;
}

export async function updateNote(user: SessionUser, id: number, patch: { body?: string; isPublic?: boolean }): Promise<Note> {
  await ownedNote(user, id);
  const set: Partial<Note> = { updatedAt: Date.now() };
  if (patch.body !== undefined) {
    set.body = patch.body.trim();
    set.embedding = toBuffer(await embedOne(set.body));
  }
  if (patch.isPublic !== undefined) set.isPublic = patch.isPublic;
  return await returned(getDb().update(schema.notes).set(set).where(eq(schema.notes.id, id)).returning());
}

export async function deleteNote(user: SessionUser, id: number, tz: string | null): Promise<void> {
  await ownedNote(user, id);
  await reopenDay(user.id, tz, { noteId: id });
  await getDb().delete(schema.notes).where(eq(schema.notes.id, id));
}

export async function notesFor(userId: string, essayId: number) {
  return await getDb()
      .select({ id: schema.notes.id, body: schema.notes.body, kind: schema.notes.kind, isPublic: schema.notes.isPublic, createdAt: schema.notes.createdAt })
      .from(schema.notes)
      .where(and(eq(schema.notes.userId, userId), eq(schema.notes.essayId, essayId)))
      .orderBy(desc(schema.notes.createdAt));
}

/* ───────────────────────────── the vault ───────────────────────────── */

export interface VaultItem {
  kind: "highlight" | "note";
  id: number;
  text: string;
  note: string | null;
  isPublic: boolean;
  createdAt: number;
  essay: ReturnType<typeof essayMeta>;
  links: Array<{ kind: "highlight" | "note"; id: number; score: number; text: string; essayTitle: string | null }>;
  score?: number;
}

export interface VaultGroup {
  key: string;
  label: string;
  items: VaultItem[];
}

/**
 * Everything a reader has kept, newest first, with semantic links between
 * thoughts from different essays. Optional search blends meaning (embedding
 * similarity) with plain text matches.
 */
export async function vault(userId: string, opts: { q?: string; group?: "recent" | "concept"; tz?: string | null } = {}): Promise<{ total: number; groups: VaultGroup[] }> {
  const [items, corpus] = await Promise.all([loadIdeas(userId), getCorpus()]);
  const db = getDb();
  const publicNotes = new Set(
    (await db.select({ id: schema.notes.id }).from(schema.notes).where(and(eq(schema.notes.userId, userId), eq(schema.notes.isPublic, true)))).map((r) => r.id),
  );
  const links = ideaLinks(items);
  const byKey = new Map(items.map((i) => [`${i.kind}:${i.id}`, i]));

  let view: VaultItem[] = items.map((i) => ({
    kind: i.kind,
    id: i.id,
    text: i.text,
    note: i.note,
    isPublic: i.kind === "note" && publicNotes.has(i.id),
    createdAt: i.createdAt,
    essay: essayMeta(corpus, i.essayId),
    links: (links.get(`${i.kind}:${i.id}`) ?? []).map((l) => {
      const other = byKey.get(`${l.kind}:${l.id}`);
      return { ...l, text: other?.text.slice(0, 140) ?? "", essayTitle: essayMeta(corpus, other?.essayId ?? null)?.title ?? null };
    }),
  }));

  const q = opts.q?.trim();
  if (q) {
    const qv = await embedOne(q);
    const needle = q.toLowerCase();
    view = view
      .map((v, k) => {
        const lexical = (v.text + " " + (v.note ?? "") + " " + (v.essay?.title ?? "")).toLowerCase().includes(needle);
        return { ...v, score: Math.max(dot(items[k].vec, qv), lexical ? 0.6 : 0) };
      })
      .filter((v) => (v.score ?? 0) >= 0.3)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    return { total: items.length, groups: view.length ? [{ key: "results", label: `Results for “${q}”`, items: view }] : [] };
  }

  view.sort((a, b) => b.createdAt - a.createdAt);
  if (opts.group === "concept") {
    // Group by the domain of the essay each thought came from: a stable, legible concept map.
    const groups = new Map<string, VaultItem[]>();
    for (const v of view) {
      const key = v.essay?.domain ?? "loose";
      groups.set(key, [...(groups.get(key) ?? []), v]);
    }
    return {
      total: items.length,
      groups: [...groups.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([key, list]) => ({ key, label: key === "loose" ? "Loose thoughts" : domainLabel(key), items: list })),
    };
  }
  const monthFmt = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: opts.tz ?? "UTC" });
  const groups = new Map<string, VaultItem[]>();
  for (const v of view) {
    const label = monthFmt.format(v.createdAt);
    groups.set(label, [...(groups.get(label) ?? []), v]);
  }
  return { total: items.length, groups: [...groups.entries()].map(([label, list]) => ({ key: label, label, items: list })) };
}
