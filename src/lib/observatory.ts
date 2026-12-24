import { desc, sql } from "drizzle-orm";
import { getDb, schema, one } from "@/db";
import type { SourcePreference } from "@/db/schema";
import { getCorpus } from "@/lib/corpus";
import { DOMAINS, domainLabel } from "@/lib/domains";
import { getSyncState, type SyncState } from "@/lib/ingest/pipeline";
import { isPublicSite } from "@/lib/site-mode";
import { isOwner } from "@/lib/owner";
import type { Discovery } from "@/lib/recommender";
import { getSettings } from "@/lib/settings";
import { tasteOf, toRef, type EssayRef, type Viewer } from "@/lib/taste";
import { dot } from "@/lib/vector";

interface Counts {
  opened: number;
  finished: number;
  sparked: number;
  bailed: number;
}

export interface DomainRow extends Counts {
  key: string;
  label: string;
  inCorpus: number;
}

export interface SourceRow extends Counts {
  id: number;
  name: string;
  siteUrl: string | null;
  domainLabel: string;
  status: string;
  essays: number;
  completionRate: number | null;
  sparkRate: number | null;
  preference: SourcePreference;
  lastSyncedAt: number | null;
  lastError: string | null;
  /** This reader added it, or runs the instance. */
  removable: boolean;
}

export type TasteMatch = EssayRef & { score: number };

export interface Observatory {
  signedIn: boolean;
  discovery: Discovery | null;
  totals: Counts & { minutes: number };
  domains: DomainRow[];
  sources: SourceRow[];
  /** Unread essays closest to what this reader finishes, and to what they drop. */
  near: TasteMatch[];
  far: TasteMatch[];
  sync: SyncState;
  lastRun: { startedAt: number; finishedAt: number | null; status: string; added: number; rejected: number; errors: number } | null;
  corpus: { essays: number; sources: number };
}

const zero = (): Counts => ({ opened: 0, finished: 0, sparked: 0, bailed: 0 });

/** What the engine knows about a reader (or a guest's local history), with the numbers it actually uses. */
export async function observatory(viewer: Viewer): Promise<Observatory> {
  const db = getDb();
  const corpus = await getCorpus();
  const taste = await tasteOf(viewer);

  const essayCount = new Map<number, number>();
  const domainCount = new Map<string, number>();
  for (const e of corpus.essays) {
    essayCount.set(e.sourceId, (essayCount.get(e.sourceId) ?? 0) + 1);
    domainCount.set(e.domain, (domainCount.get(e.domain) ?? 0) + 1);
  }

  const perSource = new Map<number, Counts>();
  const perDomain = new Map<string, Counts>();
  const totals = { ...zero(), minutes: 0 };
  for (const i of taste.events) {
    const idx = corpus.index.get(i.essayId);
    if (idx === undefined) continue;
    const e = corpus.essays[idx];
    const source = perSource.get(e.sourceId) ?? zero();
    const domain = perDomain.get(e.domain) ?? zero();
    perSource.set(e.sourceId, source);
    perDomain.set(e.domain, domain);
    const bailed = i.bailed || i.reaction === "forgettable";
    const finished = !bailed && (i.reaction !== null || i.maxScroll >= 0.7);
    for (const target of [source, domain, totals]) {
      if (i.opened) target.opened++;
      if (finished) target.finished++;
      if (i.reaction === "sparked") target.sparked++;
      if (bailed) target.bailed++;
    }
    totals.minutes += i.activeSeconds / 60;
  }
  totals.minutes = Math.round(totals.minutes);

  const domains = Object.keys(DOMAINS)
    .map((key) => ({ key, label: domainLabel(key), inCorpus: domainCount.get(key) ?? 0, ...(perDomain.get(key) ?? zero()) }))
    .filter((d) => d.inCorpus > 0)
    .sort((a, b) => b.finished - b.bailed - (a.finished - a.bailed) || b.finished - a.finished || b.inCorpus - a.inCorpus);

  const owner = viewer.userId ? await isOwner(viewer.userId) : false;
  const sources: SourceRow[] = (await db
      .select()
      .from(schema.sources))
    .filter((s) => s.status !== "pruned")
    .map((s) => {
      const st = perSource.get(s.id) ?? zero();
      return {
        id: s.id,
        name: s.name,
        siteUrl: s.siteUrl,
        domainLabel: s.domain === "auto" ? "Mixed" : domainLabel(s.domain),
        status: s.status,
        essays: essayCount.get(s.id) ?? 0,
        ...st,
        completionRate: st.opened ? st.finished / st.opened : null,
        sparkRate: st.opened ? st.sparked / st.opened : null,
        preference: taste.sourcePrefs.get(s.id) ?? "neutral",
        lastSyncedAt: s.lastSyncedAt,
        lastError: s.lastError,
        removable: !!viewer.userId && (owner || (!isPublicSite() && s.addedByUserId === viewer.userId)),
      };
    })
    .sort(
      (a, b) =>
        (b.sparkRate ?? -1) - (a.sparkRate ?? -1) ||
        (b.completionRate ?? -1) - (a.completionRate ?? -1) ||
        b.essays - a.essays ||
        a.name.localeCompare(b.name),
    );

  const nearest = (vec: Float32Array | null, n: number): TasteMatch[] => {
    if (!vec) return [];
    return corpus.essays
      .map((e, i) => ({ e, score: dot(corpus.vectors[i], vec) }))
      .filter((x) => !taste.read.has(x.e.id))
      .sort((a, b) => b.score - a.score)
      .slice(0, n)
      .map((x) => ({ ...toRef(x.e), score: x.score }));
  };

  const last = await one(db.select().from(schema.syncRuns).orderBy(desc(schema.syncRuns.startedAt)).limit(1));
  const activeSources = (await one(db.select({ n: sql<number>`count(*)::int` }).from(schema.sources).where(sql`status = 'active'`)))?.n ?? 0;

  return {
    signedIn: !!viewer.userId,
    discovery: viewer.userId ? (await getSettings(viewer.userId)).discovery : null,
    totals,
    domains,
    sources,
    near: nearest(taste.profile.pos, 4),
    far: nearest(taste.profile.neg, 3),
    sync: getSyncState(),
    lastRun: last ? { startedAt: last.startedAt, finishedAt: last.finishedAt, status: last.status, added: last.added, rejected: last.rejected, errors: last.errors } : null,
    corpus: { essays: corpus.essays.length, sources: activeSources },
  };
}
