import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { readsEverything } from "@/lib/access";
import { getCorpus, type CorpusEssay } from "@/lib/corpus";
import { domainLabel } from "@/lib/domains";
import { getSyncState } from "@/lib/ingest/pipeline";
import {
  buildProfile,
  rankSlate,
  signalOf,
  sourceAffinity,
  WINDOWS,
  type Discovery,
  type InteractionLike,
  type RankInput,
  type SignalKind,
  type TasteProfile,
  type TimeWindow,
} from "@/lib/recommender";
import { getSettings } from "@/lib/settings";
import { readerDay } from "@/lib/streak";
import { dot, weightedCentroid } from "@/lib/vector";

export interface EssayRef {
  id: number;
  title: string;
  author: string | null;
  sourceName: string;
  domain: string;
  domainLabel: string;
  readMinutes: number;
  shape: number[];
}

export interface Card extends EssayRef {
  excerpt: string;
  url: string;
  image: string | null;
  reason: string;
  /** Cosine similarity behind the reason (to the essay it names, or to the reader's taste), or null. */
  overlap: number | null;
  slot: "exploit" | "explore";
  wildcard: string | null;
  saved: boolean;
  /** This reader gets a preview and a link to the original. */
  preview: boolean;
}

export interface ContinueReading {
  id: number;
  title: string;
  sourceName: string;
  progress: number;
  minutesLeft: number;
}

export interface Slate {
  window: TimeWindow;
  windowHint: string;
  coldStart: boolean;
  items: Card[];
  continueReading: ContinueReading | null;
  /** Saved for later and not read yet, newest first. */
  saved: EssayRef[];
  needsCalibration: boolean;
  /** Lets an empty slate say why: a fresh install is still fetching its first essays. */
  library: { essays: number; syncing: boolean; sourcesDone: number; sourcesTotal: number };
}

/** One essay a reader has touched, whether it comes from their account or from a guest's browser. */
export interface ReadingEvent extends InteractionLike {
  opened: boolean;
  activeSeconds: number;
  at: number;
}

export interface UserTaste {
  profile: TasteProfile;
  events: ReadingEvent[];
  read: Set<number>;
  recentDomains: string[];
  recentReads: number[];
  affinity: Map<number, number>;
  sourcePrefs: Map<number, "boost" | "mute" | "neutral">;
}

/** A guest's signals, kept in their browser and sent with each request. Never stored server-side. */
export interface GuestSignal {
  essayId: number;
  reaction: "forgettable" | "worth" | "sparked" | null;
  bailed: boolean;
  maxScroll: number;
  saved: boolean;
  at: number;
}

/** Who is asking: an account, or a visitor with whatever their browser remembers. */
export interface Viewer {
  userId: string | null;
  guest?: GuestSignal[];
}

/** Taste for a visitor without an account: the same engine, fed from their local history. */
export async function guestTaste(signals: GuestSignal[], now = Date.now()): Promise<UserTaste> {
  const corpus = await getCorpus();
  const events = signals
    .filter((g) => corpus.index.has(g.essayId) && g.at <= now + 60_000)
    .map((g) => ({ ...g, at: Math.min(g.at, now), updatedAt: Math.min(g.at, now), calibrated: false, opened: true, activeSeconds: 0 }));
  return await buildTaste(events, [], now);
}

/** Everything the ranker needs about one reader, read from their own rows only. */
export async function loadUserTaste(userId: string | null, now = Date.now()): Promise<UserTaste> {
  if (!userId) return await buildTaste([], [], now);
  const db = getDb();
  const rows = await db.select().from(schema.interactions).where(eq(schema.interactions.userId, userId));
  const prefs = await db.select().from(schema.userSourcePrefs).where(eq(schema.userSourcePrefs.userId, userId));
  return await buildTaste(
      rows.map((i) => ({ ...i, at: i.lastActiveAt ?? i.updatedAt, opened: i.openedAt !== null })),
      prefs,
      now,
    );
}

export const tasteOf = async (viewer: Viewer): Promise<UserTaste> => (viewer.userId ? await loadUserTaste(viewer.userId) : await guestTaste(viewer.guest ?? []));

async function buildTaste(events: ReadingEvent[], prefs: Array<{ sourceId: number; preference: "boost" | "mute" | "neutral" }>, now: number): Promise<UserTaste> {
  const corpus = await getCorpus();
  const indexed = (id: number) => corpus.index.get(id);
  const signals = events.map(signalOf).filter((s) => s !== null);
  const profile = buildProfile(
    signals,
    (id) => {
      const i = indexed(id);
      return i === undefined ? undefined : corpus.vectors[i];
    },
    now,
  );
  const history: Array<{ sourceId: number; kind: SignalKind }> = [];
  for (const s of signals) {
    const i = indexed(s.essayId);
    if (i !== undefined) history.push({ sourceId: corpus.essays[i].sourceId, kind: s.kind });
  }
  const recent = events
    .filter((e) => e.opened)
    .sort((a, b) => b.at - a.at)
    .slice(0, 5)
    .map((e) => indexed(e.essayId))
    .filter((i) => i !== undefined)
    .map((i) => corpus.essays[i]);
  return {
    profile,
    events,
    read: new Set(events.filter((e) => e.opened || e.bailed || e.reaction !== null).map((e) => e.essayId)),
    recentDomains: recent.map((e) => e.domain),
    recentReads: recent.map((e) => e.id),
    affinity: sourceAffinity(history),
    sourcePrefs: new Map(prefs.map((p) => [p.sourceId, p.preference])),
  };
}

export function toRef(e: CorpusEssay): EssayRef {
  return { id: e.id, title: e.title, author: e.author, sourceName: e.sourceName, domain: e.domain, domainLabel: domainLabel(e.domain), readMinutes: e.readMinutes, shape: e.shape };
}

export async function rankInputFor(taste: UserTaste, window: TimeWindow, exclude: Iterable<number>, limit: number, discovery: Discovery = "balanced", turn = 0): Promise<RankInput> {
  const corpus = await getCorpus();
  return {
    essays: corpus.essays,
    vectors: corpus.vectors,
    profile: taste.profile,
    window,
    exclude: new Set([...taste.read, ...exclude]),
    recentDomains: taste.recentDomains,
    recentReads: taste.recentReads,
    sourcePrefs: taste.sourcePrefs,
    affinity: taste.affinity,
    titleOf: (id) => {
      const i = corpus.index.get(id);
      return i === undefined ? "an earlier essay" : corpus.essays[i].title;
    },
    limit,
    discovery,
    turn,
  };
}

const CONTINUE_WITHIN_MS = 21 * 86_400_000;

export async function getSlate(
  opts: Viewer & {
    window: TimeWindow;
    exclude?: number[];
    limit?: number;
    /** Only essays this reader can finish here: today's pick, what comes next, nudges. */
    readable?: boolean;
    /** Guests only; readers use their saved setting. */
    discovery?: Discovery;
    /** This browser's time zone, so the day turns when the reader's does. */
    tz?: string | null;
  },
): Promise<Slate> {
  const corpus = await getCorpus();
  const taste = await tasteOf(opts);
  const settings = opts.userId ? await getSettings(opts.userId) : null;
  const discovery = settings?.discovery ?? opts.discovery ?? "balanced";
  const limit = opts.limit ?? 10;
  const turn = Date.parse(readerDay(Date.now(), opts.tz ?? settings?.tz ?? null)) / 86_400_000;
  const all = await readsEverything(opts.userId);
  const closed = opts.readable && !all ? corpus.essays.filter((e) => !e.open).map((e) => e.id) : [];
  let ranked = rankSlate(await rankInputFor(taste, opts.window, [...(opts.exclude ?? []), ...closed], limit, discovery, turn));
  // Refresh paged past everything in the window: start over rather than show nothing.
  if (ranked.length === 0 && opts.exclude?.length) ranked = rankSlate(await rankInputFor(taste, opts.window, closed, limit, discovery, turn));

  const essayOf = (id: number): CorpusEssay | null => {
    const i = corpus.index.get(id);
    return i === undefined ? null : corpus.essays[i];
  };
  const saved = new Set(taste.events.filter((e) => e.saved).map((e) => e.essayId));
  const items = ranked.flatMap((r): Card[] => {
    const e = essayOf(r.essayId);
    return e ? [{ ...toRef(e), excerpt: e.excerpt, url: e.url, image: e.image?.replace(/&amp;/g, "&") ?? null, reason: r.reason, overlap: r.overlap, slot: r.slot, wildcard: r.wildcardDomain ?? null, saved: saved.has(e.id), preview: !e.open && !all }] : [];
  });

  const unfinished = (e: ReadingEvent) => !e.bailed && e.reaction === null && e.maxScroll < 0.9;
  let continueReading: ContinueReading | null = null;
  for (const e of taste.events.filter((x) => x.opened && unfinished(x) && x.maxScroll >= 0.03 && Date.now() - x.at < CONTINUE_WITHIN_MS).sort((a, b) => b.at - a.at)) {
    const essay = essayOf(e.essayId);
    if (!essay) continue;
    continueReading = { id: essay.id, title: essay.title, sourceName: essay.sourceName, progress: e.maxScroll, minutesLeft: Math.max(1, Math.round(essay.readMinutes * (1 - e.maxScroll))) };
    break;
  }

  const sync = getSyncState();
  return {
    window: opts.window,
    windowHint: WINDOWS[opts.window].hint,
    coldStart: !taste.profile.pos,
    items,
    continueReading,
    saved: taste.events
      .filter((e) => e.saved && unfinished(e))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((e) => essayOf(e.essayId))
      .filter((e) => e !== null)
      .slice(0, 50)
      .map(toRef),
    // A 20-second calibration for accounts with no taste signal yet (opening pages alone doesn't count).
    needsCalibration: settings?.calibration === "pending" && !taste.profile.pos && !taste.profile.neg && corpus.essays.length > 0,
    library: { essays: corpus.essays.length, syncing: sync.running, sourcesDone: sync.sourcesDone, sourcesTotal: sync.sourcesTotal },
  };
}

/** First-run calibration: the most representative essay of each domain, 5–25 minutes long. */
export async function getCalibrationChoices(count = 9): Promise<EssayRef[]> {
  const corpus = await getCorpus();
  const byDomain = new Map<string, number[]>();
  corpus.essays.forEach((e, i) => {
    const group = byDomain.get(e.domain);
    if (group) group.push(i);
    else byDomain.set(e.domain, [i]);
  });
  const picks: EssayRef[] = [];
  for (const idx of [...byDomain.values()].sort((a, b) => b.length - a.length)) {
    const centre = weightedCentroid(idx.map((i) => corpus.vectors[i]), idx.map(() => 1));
    if (!centre) continue;
    const pool = idx.filter((i) => corpus.essays[i].readMinutes >= 5 && corpus.essays[i].readMinutes <= 25);
    const best = (pool.length ? pool : idx).reduce((a, b) => (dot(corpus.vectors[b], centre) > dot(corpus.vectors[a], centre) ? b : a));
    picks.push(toRef(corpus.essays[best]));
    if (picks.length >= count) break;
  }
  return picks;
}
