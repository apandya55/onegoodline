import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { readsEverything } from "@/lib/access";
import { getCorpus } from "@/lib/corpus";
import { domainLabel } from "@/lib/domains";
import { embedOne } from "@/lib/embeddings";
import { dot, fromBuffer, type Vec } from "@/lib/vector";

/** Similarity at which two thoughts count as colliding. */
export const COLLISION_THRESHOLD = 0.42;

export interface IdeaItem {
  kind: "highlight" | "note";
  id: number;
  essayId: number | null;
  text: string;
  note: string | null;
  createdAt: number;
  vec: Vec;
}

export interface Passage {
  blockStart: number;
  blockEnd: number;
  text: string;
  vec: Vec;
}

export interface Collision {
  kind: "highlight" | "note";
  id: number;
  essayId: number | null;
  essayTitle: string | null;
  text: string;
  note: string | null;
  score: number;
  /** The passage of the current essay this thought lands closest to, if a passage beat the whole essay. */
  passage: { blockStart: number; text: string } | null;
}

/**
 * Pure scoring: a past thought collides with the current essay when its
 * similarity to the essay as a whole, or to any single passage, clears the
 * threshold. Thoughts from the current essay itself never count.
 */
export function scoreEssayCollisions(
  items: IdeaItem[],
  essay: { id: number; vec: Vec; passages: Passage[] },
  threshold = COLLISION_THRESHOLD,
): Array<Omit<Collision, "essayTitle">> {
  const out: Array<Omit<Collision, "essayTitle">> = [];
  for (const item of items) {
    if (item.essayId === essay.id) continue;
    let score = dot(item.vec, essay.vec);
    let passage: Passage | null = null;
    for (const p of essay.passages) {
      const s = dot(item.vec, p.vec);
      if (s > score) {
        score = s;
        passage = p;
      }
    }
    if (score < threshold) continue;
    out.push({
      kind: item.kind,
      id: item.id,
      essayId: item.essayId,
      text: item.text,
      note: item.note,
      score,
      passage: passage ? { blockStart: passage.blockStart, text: passage.text.slice(0, 220) } : null,
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Pure scoring for a thought being written right now. */
export function scoreTextCollisions(items: IdeaItem[], vec: Vec, excludeEssayId: number | null, threshold = COLLISION_THRESHOLD) {
  return items
    .filter((i) => excludeEssayId === null || i.essayId !== excludeEssayId)
    .map((i) => ({ kind: i.kind, id: i.id, essayId: i.essayId, text: i.text, note: i.note, score: dot(i.vec, vec), passage: null }))
    .filter((c) => c.score >= threshold)
    .sort((a, b) => b.score - a.score);
}

/** A reader's own highlights and notes, with vectors. Never anyone else's. */
export async function loadIdeas(userId: string): Promise<IdeaItem[]> {
  const db = getDb();
  const hs = await db.select().from(schema.highlights).where(eq(schema.highlights.userId, userId));
  const ns = await db.select().from(schema.notes).where(eq(schema.notes.userId, userId));
  return [
    ...hs.map((h) => ({ kind: "highlight" as const, id: h.id, essayId: h.essayId, text: h.quote, note: h.note, createdAt: h.createdAt, vec: fromBuffer(h.embedding) })),
    ...ns.map((n) => ({ kind: "note" as const, id: n.id, essayId: n.essayId, text: n.body, note: null, createdAt: n.createdAt, vec: fromBuffer(n.embedding) })),
  ];
}

async function withTitles<T extends { essayId: number | null }>(rows: T[]): Promise<Array<T & { essayTitle: string | null }>> {
  const corpus = await getCorpus();
  return rows.map((r) => {
    const i = r.essayId === null ? undefined : corpus.index.get(r.essayId);
    return { ...r, essayTitle: i === undefined ? null : corpus.essays[i].title };
  });
}

export async function findEssayCollisions(userId: string, essayId: number, limit = 8): Promise<Collision[]> {
  const corpus = await getCorpus();
  const idx = corpus.index.get(essayId);
  if (idx === undefined) return [];
  const passages = (await getDb()
      .select()
      .from(schema.essayChunks)
      .where(eq(schema.essayChunks.essayId, essayId)))
    .map((c) => ({ blockStart: c.blockStart, blockEnd: c.blockEnd, text: c.text, vec: fromBuffer(c.embedding) }));
  const found = (await withTitles(scoreEssayCollisions(await loadIdeas(userId), { id: essayId, vec: corpus.vectors[idx], passages }))).slice(0, limit);
  // A preview has no passage to jump to, and the passage is part of the text.
  return corpus.essays[idx].open || (await readsEverything(userId)) ? found : found.map((c) => ({ ...c, passage: null }));
}

export interface EssayMatch {
  id: number;
  title: string;
  sourceName: string;
  domainLabel: string;
  readMinutes: number;
  score: number;
}

/** Floor for "this essay connects to your idea": below it, matches are topical noise. */
export const ESSAY_MATCH_THRESHOLD = 0.3;

/** Essays across the whole shared corpus closest to a thought (cosine on unit vectors). */
export async function matchCorpus(vec: Vec, limit = 5, excludeEssayId: number | null = null, threshold = ESSAY_MATCH_THRESHOLD): Promise<EssayMatch[]> {
  const corpus = await getCorpus();
  const scored: Array<{ i: number; score: number }> = [];
  for (let i = 0; i < corpus.vectors.length; i++) {
    if (corpus.essays[i].id === excludeEssayId) continue;
    const score = dot(vec, corpus.vectors[i]);
    if (score >= threshold) scored.push({ i, score });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ i, score }) => {
      const e = corpus.essays[i];
      return { id: e.id, title: e.title, sourceName: e.sourceName, domainLabel: domainLabel(e.domain), readMinutes: e.readMinutes, score: Math.round(score * 1000) / 1000 };
    });
}

/** A new thought, checked against the reader's own past ideas and against every essay. */
export async function connectThought(userId: string, text: string, opts: { essayId?: number | null; excludeNoteId?: number } = {}) {
  const vec = await embedOne(text);
  const ideas = (await withTitles(scoreTextCollisions(await loadIdeas(userId), vec, opts.essayId ?? null)))
    .filter((c) => !(c.kind === "note" && c.id === opts.excludeNoteId))
    .slice(0, 6);
  return { ideas, essays: await matchCorpus(vec, 5, opts.essayId ?? null) };
}

export async function findTextCollisions(userId: string, text: string, essayId: number | null, limit = 6): Promise<Collision[]> {
  const vec = await embedOne(text);
  return (await withTitles(scoreTextCollisions(await loadIdeas(userId), vec, essayId))).slice(0, limit);
}

/** Every pair is compared, so only this many of the newest thoughts are linked. More would hold up the whole site. */
const LINKED = 400;

/** Semantic links between a reader's own thoughts from different essays (Idea Vault). */
export function ideaLinks(all: IdeaItem[], threshold = COLLISION_THRESHOLD, perItem = 2) {
  const items = all.length > LINKED ? all.toSorted((a, b) => b.createdAt - a.createdAt).slice(0, LINKED) : all;
  const links = new Map<string, Array<{ kind: IdeaItem["kind"]; id: number; score: number }>>();
  for (let a = 0; a < items.length; a++) {
    const found: Array<{ kind: IdeaItem["kind"]; id: number; score: number }> = [];
    for (let b = 0; b < items.length; b++) {
      if (a === b || (items[a].essayId !== null && items[a].essayId === items[b].essayId)) continue;
      const s = dot(items[a].vec, items[b].vec);
      if (s >= threshold) found.push({ kind: items[b].kind, id: items[b].id, score: s });
    }
    links.set(`${items[a].kind}:${items[a].id}`, found.sort((x, y) => y.score - x.score).slice(0, perItem));
  }
  return links;
}
