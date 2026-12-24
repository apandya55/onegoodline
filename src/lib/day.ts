import { and, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { getDb, one, schema } from "@/db";
import { loadIdeas, scoreTextCollisions } from "@/lib/collisions";
import { getCorpus } from "@/lib/corpus";
import type { CoverSeed } from "@/lib/cover";
import { shorten } from "@/lib/cloze";
import { getSettings, updateSettings } from "@/lib/settings";
import { addDays, readerDay, runOf } from "@/lib/streak";
import type { Vec } from "@/lib/vector";

const DAY = 86_400_000;

export interface DayCell {
  day: string;
  /** "open" is today before anything was kept. */
  state: "kept" | "rest" | "missed" | "open" | "ahead";
  essay: (CoverSeed & { id: number; title: string }) | null;
}

export interface RunView {
  current: number;
  longest: number;
  rest: number;
  nextRestIn: number | null;
}

export interface KeptLine {
  day: string;
  text: string;
  note: string | null;
  essay: { id: number; title: string; author: string | null; domain: string } | null;
}

export interface Today {
  day: string;
  run: RunView;
  /** The last six days and today. */
  week: DayCell[];
  /** What closed today, if anything has. */
  line: KeptLine | null;
  /** Everything ever kept: highlights and notes. */
  kept: number;
}

export interface Month {
  month: string;
  /** The first month with anything in it. */
  first: string;
  today: string;
  cells: DayCell[];
  run: RunView;
  kept: number;
  lines: KeptLine[];
}

/** An older thought that today's line runs into. */
export interface Touch {
  text: string;
  daysAgo: number;
  essay: { id: number; title: string; domain: string } | null;
}

/** The time zone to count days in: this browser's, or the last one we saw. */
export async function zoneOf(userId: string, tz: string | null): Promise<string | null> {
  return tz ?? (await getSettings(userId)).tz;
}

/** Remembers when and where they were last here, so nudges land at the right hour and stop when they are ignored. */
export async function markSeen(userId: string, tz: string | null, now = Date.now()): Promise<void> {
  const s = await getSettings(userId);
  const moved = tz !== null && tz !== s.tz;
  const stale = now - s.seenAt > 3_600_000;
  // A nudge sent since then has just been answered, however recent the last visit was.
  const answered = !stale && !!(await one(getDb().select({ at: schema.nudges.sentAt }).from(schema.nudges).where(and(eq(schema.nudges.userId, userId), gte(schema.nudges.sentAt, s.seenAt))).limit(1)));
  if (moved || stale || answered) await updateSettings(userId, { seenAt: now, ...(moved ? { tz } : {}) });
}

type DayRow = typeof schema.days.$inferSelect;
const daysOf = (userId: string): Promise<DayRow[]> => getDb().select().from(schema.days).where(eq(schema.days.userId, userId));

async function essayCard(id: number | null) {
  const corpus = await getCorpus();
  const i = id === null ? undefined : corpus.index.get(id);
  return i === undefined ? null : corpus.essays[i];
}

async function cell(day: string, today: string, rows: Map<string, DayRow>, rested: Set<string>): Promise<DayCell> {
  const row = rows.get(day);
  if (row) {
    const e = await essayCard(row.essayId);
    return { day, state: "kept", essay: e && { id: e.id, title: e.title, domain: e.domain, readMinutes: e.readMinutes, shape: e.shape } };
  }
  return { day, state: rested.has(day) ? "rest" : day === today ? "open" : day > today ? "ahead" : "missed", essay: null };
}

async function linesFor(rows: DayRow[]): Promise<KeptLine[]> {
  if (!rows.length) return [];
  const { highlights: h, notes: n } = schema;
  const ids = (key: "highlightId" | "noteId") => rows.map((r) => r[key]).filter((id) => id !== null);
  const [hs, ns] = await Promise.all([
    ids("highlightId").length ? getDb().select({ id: h.id, text: h.quote, note: h.note }).from(h).where(inArray(h.id, ids("highlightId"))) : [],
    ids("noteId").length ? getDb().select({ id: n.id, text: n.body }).from(n).where(inArray(n.id, ids("noteId"))) : [],
  ]);
  const quotes = new Map(hs.map((x) => [x.id, x]));
  const written = new Map(ns.map((x) => [x.id, x]));
  const out: KeptLine[] = [];
  for (const r of rows) {
    const quote = r.highlightId === null ? undefined : quotes.get(r.highlightId);
    const text = quote?.text ?? (r.noteId === null ? undefined : written.get(r.noteId)?.text);
    if (!text) continue; // deleted since: the day still counts, the words are gone
    const e = await essayCard(r.essayId);
    out.push({ day: r.day, text: shorten(text), note: quote?.note ?? null, essay: e && { id: e.id, title: e.title, author: e.author ?? e.sourceName, domain: e.domain } });
  }
  return out;
}

async function keptCount(userId: string): Promise<number> {
  const count = (t: typeof schema.highlights | typeof schema.notes) => one(getDb().select({ n: sql<number>`count(*)::int` }).from(t).where(eq(t.userId, userId)));
  const [h, n] = await Promise.all([count(schema.highlights), count(schema.notes)]);
  return (h?.n ?? 0) + (n?.n ?? 0);
}

export async function getToday(userId: string, tz: string | null, now = Date.now()): Promise<Today> {
  const today = readerDay(now, await zoneOf(userId, tz));
  const [list, kept] = await Promise.all([daysOf(userId), keptCount(userId)]);
  const rows = new Map(list.map((r) => [r.day, r]));
  const { rested, ...run } = runOf(rows.keys(), today);
  const week = await Promise.all([-6, -5, -4, -3, -2, -1, 0].map((d) => cell(addDays(today, d), today, rows, rested)));
  const row = rows.get(today);
  return { day: today, run, week, line: row ? ((await linesFor([row]))[0] ?? null) : null, kept };
}

export async function getMonth(userId: string, tz: string | null, month: string | null, now = Date.now()): Promise<Month> {
  const today = readerDay(now, await zoneOf(userId, tz));
  const list = await daysOf(userId);
  const rows = new Map(list.map((r) => [r.day, r]));
  const { rested, ...run } = runOf(rows.keys(), today);
  const first = [...rows.keys()].sort()[0]?.slice(0, 7) ?? today.slice(0, 7);
  const shown = month && month >= first && month <= today.slice(0, 7) ? month : today.slice(0, 7);
  const cells: Array<Promise<DayCell>> = [];
  for (let d = `${shown}-01`; d.startsWith(shown); d = addDays(d, 1)) cells.push(cell(d, today, rows, rested));
  const inMonth = list.filter((r) => r.day.startsWith(shown)).sort((a, b) => (a.day < b.day ? 1 : -1));
  return { month: shown, first, today, cells: await Promise.all(cells), run, kept: await keptCount(userId), lines: await linesFor(inMonth) };
}

/** Days kept in the last seven, for the Sunday look back. */
export async function keptSince(userId: string, from: string, to: string): Promise<KeptLine[]> {
  const rows = await getDb().select().from(schema.days).where(and(eq(schema.days.userId, userId), gte(schema.days.day, from), lte(schema.days.day, to))).orderBy(desc(schema.days.day));
  return linesFor(rows);
}

/**
 * The first line kept from an essay closes the day. Returns what to show, or null when today was already done.
 */
export async function closeDay(
  userId: string,
  tz: string | null,
  line: { essayId: number; text: string; vec: Vec; highlightId?: number; noteId?: number },
  now = Date.now(),
): Promise<{ today: Today; touch: Touch | null } | null> {
  const zone = await zoneOf(userId, tz);
  const [added] = await getDb()
    .insert(schema.days)
    .values({ userId, day: readerDay(now, zone), essayId: line.essayId, highlightId: line.highlightId ?? null, noteId: line.noteId ?? null, createdAt: now })
    .onConflictDoNothing()
    .returning();
  if (!added) return null;
  const ideas = await loadIdeas(userId);
  const best = scoreTextCollisions(ideas, line.vec, line.essayId)[0];
  const idea = best && ideas.find((i) => i.kind === best.kind && i.id === best.id);
  const e = await essayCard(idea?.essayId ?? null);
  return {
    today: await getToday(userId, zone, now),
    touch: idea ? { text: shorten(idea.text), daysAgo: Math.round((now - idea.createdAt) / DAY), essay: e && { id: e.id, title: e.title, domain: e.domain } } : null,
  };
}

/**
 * A line kept before signing in counts on the day it was kept. A new account can bring one such day, from the week
 * before it was made; anything older, or in an account that already has days, is kept without closing one.
 */
export async function closeGuestDay(userId: string, tz: string | null, line: Parameters<typeof closeDay>[2], keptAt: number, now = Date.now()): ReturnType<typeof closeDay> {
  const zone = await zoneOf(userId, tz);
  if (readerDay(keptAt, zone) === readerDay(now, zone)) return closeDay(userId, tz, line, now);
  const [reader, before] = await Promise.all([
    one(getDb().select({ createdAt: schema.user.createdAt }).from(schema.user).where(eq(schema.user.id, userId))),
    one(getDb().select({ day: schema.days.day }).from(schema.days).where(eq(schema.days.userId, userId)).limit(1)),
  ]);
  if (reader && !before && keptAt < reader.createdAt.getTime() && now - keptAt <= 7 * DAY) await closeDay(userId, tz, line, keptAt);
  return null;
}

/** Deleting the line that closed today hands the day to the next line kept today, or opens it again. Earlier days stand. */
export async function reopenDay(userId: string, tz: string | null, line: { highlightId: number } | { noteId: number }, now = Date.now()): Promise<void> {
  const { days: d, highlights: h, notes: n } = schema;
  const zone = await zoneOf(userId, tz);
  const today = readerDay(now, zone);
  const closed = and(eq(d.userId, userId), eq(d.day, today), "highlightId" in line ? eq(d.highlightId, line.highlightId) : eq(d.noteId, line.noteId));
  if (!(await one(getDb().select({ day: d.day }).from(d).where(closed)))) return;
  const since = now - 2 * DAY;
  const [hs, ns] = await Promise.all([
    getDb().select({ id: h.id, essayId: h.essayId, at: h.createdAt }).from(h).where(and(eq(h.userId, userId), gte(h.createdAt, since))),
    getDb().select({ id: n.id, essayId: n.essayId, at: n.createdAt }).from(n).where(and(eq(n.userId, userId), gte(n.createdAt, since), isNotNull(n.essayId))),
  ]);
  const next = [
    ...hs.filter((x) => !("highlightId" in line && x.id === line.highlightId)).map((x) => ({ essayId: x.essayId, at: x.at, highlightId: x.id, noteId: null })),
    ...ns.filter((x) => !("noteId" in line && x.id === line.noteId)).map((x) => ({ essayId: x.essayId, at: x.at, highlightId: null, noteId: x.id })),
  ]
    .filter((x) => readerDay(x.at, zone) === today)
    .sort((a, b) => a.at - b.at)[0];
  if (next) await getDb().update(d).set({ essayId: next.essayId, highlightId: next.highlightId, noteId: next.noteId }).where(closed);
  else await getDb().delete(d).where(closed);
}
