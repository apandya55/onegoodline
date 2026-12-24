import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { getDb, one, schema } from "@/db";
import { getCorpus } from "@/lib/corpus";
import { cloze, shorten, type Cloze } from "@/lib/cloze";
import { HttpError } from "@/lib/errors";

const DAY = 86_400_000;
/** Days until a kept thought returns, each time the reader still has it. */
export const LOOKBACK_DAYS = [1, 3, 7, 21, 60, 180];

export interface LookbackItem {
  kind: "highlight" | "note";
  id: number;
  text: string;
  note: string | null;
  daysAgo: number;
  /** The same line with its key words missing, or null when it is too short to ask about. */
  cloze: Cloze | null;
  /** Days until it returns if they still have it. */
  nextInDays: number;
  essay: { id: number; title: string; author: string | null; domain: string } | null;
}

/** Had it: wait longer. Lost it: back tomorrow. Drop: never again (it stays in their notes). */
export type LookbackAnswer = "had" | "lost" | "drop";

/** When a thought is next due. Step 0 counts from the day it was written; a step of -1 means "let it go". */
const dueAt = (t: typeof schema.highlights | typeof schema.notes) => sql<number>`coalesce(${t.resurfaceAt}, ${t.createdAt} + ${LOOKBACK_DAYS[0] * DAY}::bigint)`;

/** The one thing worth showing again today: the most overdue highlight or note. */
export async function nextLookback(userId: string, now = Date.now()): Promise<LookbackItem | null> {
  const db = getDb();
  const { highlights: h, notes: n } = schema;
  const [hit, note] = await Promise.all([
    one(db.select({ id: h.id, text: h.quote, note: h.note, createdAt: h.createdAt, essayId: h.essayId, step: h.resurfaceStep, due: dueAt(h) }).from(h).where(and(eq(h.userId, userId), gte(h.resurfaceStep, 0), lte(dueAt(h), now))).orderBy(asc(dueAt(h))).limit(1)),
    one(db.select({ id: n.id, text: n.body, createdAt: n.createdAt, essayId: n.essayId, step: n.resurfaceStep, due: dueAt(n) }).from(n).where(and(eq(n.userId, userId), gte(n.resurfaceStep, 0), lte(dueAt(n), now))).orderBy(asc(dueAt(n))).limit(1)),
  ]);
  const pick = hit && (!note || Number(hit.due) <= Number(note.due)) ? { kind: "highlight" as const, ...hit } : note ? { kind: "note" as const, note: null, ...note } : null;
  if (!pick) return null;
  const corpus = await getCorpus();
  const i = pick.essayId === null ? undefined : corpus.index.get(pick.essayId);
  const essay = i === undefined ? null : corpus.essays[i];
  return {
    kind: pick.kind,
    id: pick.id,
    text: shorten(pick.text),
    note: pick.note,
    daysAgo: Math.max(1, Math.round((now - pick.createdAt) / DAY)),
    cloze: cloze(pick.text),
    nextInDays: LOOKBACK_DAYS[Math.min(pick.step + 1, LOOKBACK_DAYS.length - 1)],
    essay: essay && { id: essay.id, title: essay.title, author: essay.author, domain: essay.domain },
  };
}

export async function answerLookback(userId: string, kind: "highlight" | "note", id: number, answer: LookbackAnswer, now = Date.now()): Promise<void> {
  const t = kind === "highlight" ? schema.highlights : schema.notes;
  const row = await one(getDb().select({ step: t.resurfaceStep }).from(t).where(and(eq(t.id, id), eq(t.userId, userId))));
  if (!row) throw new HttpError(404, "That note is gone");
  const step = answer === "had" ? Math.min(row.step + 1, LOOKBACK_DAYS.length - 1) : 0;
  await getDb()
    .update(t)
    .set(answer === "drop" ? { resurfaceStep: -1 } : { resurfaceStep: step, resurfaceAt: now + LOOKBACK_DAYS[step] * DAY })
    .where(and(eq(t.id, id), eq(t.userId, userId)));
}
