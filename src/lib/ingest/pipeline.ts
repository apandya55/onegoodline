import crypto from "node:crypto";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { getDb, schema, returned, one } from "@/db";
import type { Source, SyncStats } from "@/db/schema";
import { config } from "@/lib/config";
import { isDomainKey } from "@/lib/domains";
import { HttpError } from "@/lib/errors";
import { toBuffer } from "@/lib/vector";
import { invalidateCorpus } from "@/lib/corpus";
import { classifyDomain } from "./classify";
import { embedEssay } from "./embed-essay";
import { extractFromPage } from "./extract";
import { looksLikeFeed, parseFeed, readSource, type FeedEntry } from "./feeds";
import { fetchText, type FetchResult } from "./fetch";
import { assessQuality, explainRejection, looksTruncated, type RejectReason } from "./quality";
import { finalizeArticleHtml } from "./sanitize";
import { SEED_SOURCES } from "./seed-sources";
import { assertPublicHost, BlockedUrlError } from "./ssrf";
import { cleanByline, cleanTitle, countWords, makeExcerpt, normalizeTitle, readMinutes } from "./text";
import { cleanUrl, hostOf, urlKey } from "./url";

const DAY = 86_400_000;
const TRANSIENT: RejectReason[] = ["fetch-failed", "extract-failed"];

export type EntryOutcome =
  | { status: "added"; essayId: number }
  | { status: "skipped" }
  | { status: "rejected"; reason: RejectReason; detail: string };

interface KnownSets {
  urlKeys: Set<string>;
  titles: Set<string>;
  skipped: Map<string, { reason: string; checkedAt: number }>;
}

async function loadKnown(): Promise<KnownSets> {
  const db = getDb();
  const rows = await db.select({ urlKey: schema.essays.urlKey, normTitle: schema.essays.normTitle }).from(schema.essays);
  const skipped = await db.select().from(schema.skippedItems);
  return {
    urlKeys: new Set(rows.map((r) => r.urlKey)),
    titles: new Set(rows.map((r) => r.normTitle).filter((t) => t.length >= 12)),
    skipped: new Map(skipped.map((s) => [s.urlKey, { reason: s.reason, checkedAt: s.checkedAt }])),
  };
}

function recentlySkipped(known: KnownSets, key: string): boolean {
  const s = known.skipped.get(key);
  if (!s) return false;
  if (s.reason === "trimmed") return true; // removed to save room, for good
  const ttl = TRANSIENT.includes(s.reason as RejectReason) ? DAY : 30 * DAY;
  return Date.now() - s.checkedAt < ttl;
}

async function recordSkip(sourceId: number | null, url: string, title: string | null, reason: RejectReason | "trimmed", known: KnownSets): Promise<void> {
  const key = urlKey(url);
  const now = Date.now();
  await getDb()
        .insert(schema.skippedItems)
        .values({ urlKey: key, sourceId, url, title, reason, checkedAt: now })
        .onConflictDoUpdate({ target: schema.skippedItems.urlKey, set: { reason, checkedAt: now, title } });
  known.skipped.set(key, { reason, checkedAt: now });
}

interface Prepared {
  url: string;
  title: string;
  author: string | null;
  html: string;
  text: string;
  blocks: string[];
  wordCount: number;
  publishedAt: number | null;
  pageText?: string;
}

/**
 * Decide where the essay text comes from: the feed's full text when it is complete, the page otherwise.
 * `fetched` is that page when the caller already has it.
 */
async function prepare(source: Source, entry: FeedEntry, fetched?: FetchResult): Promise<Prepared | { reason: RejectReason; detail: string }> {
  const floor = Math.max(config.ingest.minWords, source.config?.minWords ?? 0);
  const siteNames = [source.name, hostOf(entry.link)];
  const feedTitle = entry.title ? cleanTitle(entry.title, siteNames) : null;

  if (entry.contentHtml) {
    const cleaned = finalizeArticleHtml(entry.contentHtml, entry.link, feedTitle ?? undefined);
    const words = countWords(cleaned.text);
    if (words >= floor && !looksTruncated(cleaned.text) && feedTitle) {
      return {
        url: entry.link,
        title: feedTitle,
        author: cleanByline(entry.author) ?? source.author ?? null,
        html: cleaned.html,
        text: cleaned.text,
        blocks: cleaned.blocks,
        wordCount: words,
        publishedAt: entry.publishedAt,
      };
    }
  }

  let page: FetchResult;
  try {
    page = fetched ?? (await fetchText(entry.link));
  } catch (err) {
    return { reason: "fetch-failed", detail: err instanceof Error ? err.message : String(err) };
  }
  if (!page.ok) return { reason: "fetch-failed", detail: `HTTP ${page.status}` };
  if (!/html/i.test(page.contentType) && !/^\s*</.test(page.text)) return { reason: "not-an-essay", detail: `content-type ${page.contentType}` };

  const extracted = extractFromPage(page.text, page.url);
  if (!extracted) return { reason: "extract-failed", detail: "Readability found no article" };
  const url = extracted.canonicalUrl && hostOf(extracted.canonicalUrl) === hostOf(page.url) ? extracted.canonicalUrl : cleanUrl(page.url) ?? entry.link;
  const title = feedTitle ?? (extracted.title ? cleanTitle(extracted.title, [...siteNames, extracted.siteName]) : null);
  if (!title) return { reason: "extract-failed", detail: "no title" };
  const cleaned = finalizeArticleHtml(extracted.contentHtml, url, title);
  return {
    url,
    title,
    author: cleanByline(entry.author) ?? cleanByline(extracted.byline) ?? source.author ?? null,
    html: cleaned.html,
    text: cleaned.text,
    blocks: cleaned.blocks,
    wordCount: countWords(cleaned.text),
    publishedAt: entry.publishedAt ?? extracted.publishedAt,
    pageText: extracted.pageText,
  };
}

/** Embeds, classifies and saves an essay that has passed every check. */
export async function storeEssay(source: Source, prepared: Prepared, given: { key: string; normTitle: string; domain?: string }): Promise<number> {
  const excerpt = makeExcerpt(prepared.blocks);
  const embedded = await embedEssay(prepared.title, excerpt, prepared.blocks);
  let domain = given.domain ?? source.domain;
  let domainMethod: "source" | "knn" = "source";
  if (!isDomainKey(domain)) {
    const c = await classifyDomain(embedded.vector, source.config?.fallbackDomain ?? "thinking");
    domain = c.domain;
    domainMethod = c.method === "knn" ? "knn" : "source";
    // Fallback assignments on eclectic sources are still guesses, never kNN anchors.
    if (c.method === "source") domainMethod = "knn";
  }

  const now = Date.now();
  const db = getDb();
  const essayId = await db.transaction(async (tx) => {
      const inserted = await returned(tx
            .insert(schema.essays)
            .values({
              sourceId: source.id,
              url: prepared.url,
              urlKey: given.key,
              title: prepared.title,
              normTitle: given.normTitle,
              author: prepared.author,
              excerpt,
              contentHtml: prepared.html,
              contentText: prepared.text,
              wordCount: prepared.wordCount,
              readMinutes: readMinutes(prepared.wordCount),
              domain,
              domainMethod,
              publishedAt: prepared.publishedAt,
              ingestedAt: now,
              embedding: toBuffer(embedded.vector),
              embeddingModel: embedded.model,
              contentHash: crypto.createHash("sha1").update(prepared.text).digest("hex"),
            })
            .returning({ id: schema.essays.id }));
      if (embedded.chunks.length) {
        await tx.insert(schema.essayChunks)
                  .values(
                    embedded.chunks.map((c) => ({
                      essayId: inserted.id,
                      idx: c.idx,
                      blockStart: c.blockStart,
                      blockEnd: c.blockEnd,
                      text: c.text.slice(0, 2000),
                      embedding: toBuffer(c.vector),
                    })),
                  );
      }
      return inserted.id;
    });
  invalidateCorpus();
  return essayId;
}

/** Full path for one feed entry: dedupe → content → gate → embed → classify → insert. */
export async function processEntry(source: Source, entry: FeedEntry, known: KnownSets, fetched?: FetchResult): Promise<EntryOutcome> {
  const key = urlKey(entry.link);
  if (known.urlKeys.has(key) || recentlySkipped(known, key)) return { status: "skipped" };
  if (entry.title) {
    const nt = normalizeTitle(cleanTitle(entry.title));
    if (nt.length >= 12 && known.titles.has(nt)) {
      await recordSkip(source.id, entry.link, entry.title, "duplicate", known);
      return { status: "rejected", reason: "duplicate", detail: "same title already in corpus" };
    }
  }

  const prepared = await prepare(source, entry, fetched);
  if ("reason" in prepared) {
    await recordSkip(source.id, entry.link, entry.title, prepared.reason, known);
    return { status: "rejected", ...prepared };
  }

  const canonKey = urlKey(prepared.url);
  const normTitle = normalizeTitle(prepared.title);
  // A feed can list a trimmed essay under another address than the one it was stored with.
  if (known.skipped.get(canonKey)?.reason === "trimmed") {
    await recordSkip(source.id, entry.link, prepared.title, "trimmed", known);
    return { status: "skipped" };
  }
  if (known.urlKeys.has(canonKey) || (normTitle.length >= 12 && known.titles.has(normTitle))) {
    await recordSkip(source.id, entry.link, prepared.title, "duplicate", known);
    return { status: "rejected", reason: "duplicate", detail: "canonical URL or title already in corpus" };
  }

  const verdict = assessQuality({
    title: prepared.title,
    text: prepared.text,
    html: prepared.html,
    wordCount: prepared.wordCount,
    minWords: source.config?.minWords,
    hasAudio: entry.hasAudio,
    pageText: prepared.pageText,
  });
  if (!verdict.ok) {
    await recordSkip(source.id, entry.link, prepared.title, verdict.reason, known);
    return { status: "rejected", reason: verdict.reason, detail: verdict.detail };
  }

  const essayId = await storeEssay(source, prepared, { key: canonKey, normTitle });
  known.urlKeys.add(canonKey);
  known.urlKeys.add(key);
  if (normTitle.length >= 12) known.titles.add(normTitle);
  return { status: "added", essayId };
}

export interface SourceSyncResult extends SyncStats {
  sourceId: number;
  error?: string;
}

export async function syncSource(
  source: Source,
  opts: { maxNew?: number; known?: KnownSets; onEvent?: (msg: string) => void } = {},
): Promise<SourceSyncResult> {
  const t0 = Date.now();
  const known = opts.known ?? (await loadKnown());
  const maxNew = opts.maxNew ?? source.config?.maxItems ?? config.ingest.maxNewPerSource;
  const stats: SourceSyncResult = { sourceId: source.id, seen: 0, added: 0, skipped: 0, rejected: {}, errors: 0, ms: 0 };
  const db = getDb();
  try {
    const feed = await readSource(source);
    let attempts = 0;
    for (const entry of feed.entries) {
      if (stats.added >= maxNew || attempts >= maxNew * 3 + 4) break;
      stats.seen++;
      const outcome = await processEntry(source, entry, known);
      if (outcome.status === "skipped") {
        stats.skipped++;
        continue;
      }
      attempts++;
      if (outcome.status === "added") {
        stats.added++;
        opts.onEvent?.(`+ ${source.name}: ${entry.title ?? entry.link}`);
      } else {
        stats.rejected[outcome.reason] = (stats.rejected[outcome.reason] ?? 0) + 1;
        if (outcome.reason === "fetch-failed" || outcome.reason === "extract-failed") stats.errors++;
      }
    }
    stats.ms = Date.now() - t0;
    await db.update(schema.sources)
            .set({ status: "active", lastError: null, lastSyncedAt: Date.now(), lastStats: stats })
            .where(eq(schema.sources.id, source.id));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    stats.error = message;
    stats.errors++;
    stats.ms = Date.now() - t0;
    await db.update(schema.sources)
            .set({ status: "error", lastError: message.slice(0, 300), lastSyncedAt: Date.now(), lastStats: stats })
            .where(eq(schema.sources.id, source.id));
    opts.onEvent?.(`! ${source.name}: ${message}`);
  }
  return stats;
}

/* ───────────────────────────── sync runs with live progress ───────────────────────────── */

export interface SyncState {
  runId: number | null;
  running: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  sourcesTotal: number;
  sourcesDone: number;
  current: string[];
  added: number;
  rejected: number;
  errors: number;
  log: string[];
}

const globalSync = globalThis as unknown as { __appSync?: SyncState; __appSyncPromise?: Promise<SyncState> };

function emptyState(): SyncState {
  return { runId: null, running: false, startedAt: null, finishedAt: null, sourcesTotal: 0, sourcesDone: 0, current: [], added: 0, rejected: 0, errors: 0, log: [] };
}

export function getSyncState(): SyncState {
  return globalSync.__appSync ?? emptyState();
}

export async function upsertSeedSources(): Promise<number> {
  const db = getDb();
  const now = Date.now();
  for (const s of SEED_SOURCES) {
    await db.insert(schema.sources)
            .values({ name: s.name, author: s.author ?? null, siteUrl: s.siteUrl, feedUrl: s.feedUrl, kind: s.kind, domain: s.domain, config: s.config ?? null, isSeed: true, createdAt: now })
            .onConflictDoUpdate({
              target: schema.sources.feedUrl,
              set: { name: s.name, author: s.author ?? null, siteUrl: s.siteUrl, kind: s.kind, domain: s.domain, config: s.config ?? null, isSeed: true },
            });
  }
  return SEED_SOURCES.length;
}

/**
 * Sync a set of sources (default: all active and errored feed/sitemap sources).
 * Fixed-domain sources run first so kNN classification of "auto" sources has
 * labelled neighbours. Returns when finished; callers in route handlers don't await it.
 */
export async function runSync(opts: { trigger: string; userId?: string | null; sourceIds?: number[]; concurrency?: number; maxNew?: number; onEvent?: (msg: string) => void }): Promise<SyncState> {
  if (globalSync.__appSyncPromise && globalSync.__appSync?.running) return globalSync.__appSyncPromise;
  const db = getDb();
  const where = opts.sourceIds?.length
    ? inArray(schema.sources.id, opts.sourceIds)
    : and(inArray(schema.sources.kind, ["rss", "sitemap"]), inArray(schema.sources.status, ["active", "error"]));
  const list = await db.select().from(schema.sources).where(where);
  const ordered = [...list.filter((s) => isDomainKey(s.domain)), ...list.filter((s) => !isDomainKey(s.domain))];

  const run = await returned(db
      .insert(schema.syncRuns)
      .values({ trigger: opts.trigger, userId: opts.userId ?? null, status: "running", startedAt: Date.now(), sourcesTotal: ordered.length })
      .returning({ id: schema.syncRuns.id }));
  const state: SyncState = { ...emptyState(), runId: run.id, running: true, startedAt: Date.now(), sourcesTotal: ordered.length };
  globalSync.__appSync = state;
  const log = (msg: string) => {
    state.log = [...state.log.slice(-39), msg];
    opts.onEvent?.(msg);
  };

  const work = (async () => {
    const known = await loadKnown();
    const concurrency = opts.concurrency ?? config.ingest.concurrency;
    const waves = [ordered.filter((s) => isDomainKey(s.domain)), ordered.filter((s) => !isDomainKey(s.domain))];
    try {
      for (const wave of waves) {
        let cursor = 0;
        const worker = async () => {
          while (cursor < wave.length) {
            const source = wave[cursor++];
            state.current = [...state.current, source.name];
            const res = await syncSource(source, { known, maxNew: opts.maxNew, onEvent: log });
            state.current = state.current.filter((n) => n !== source.name);
            state.sourcesDone++;
            state.added += res.added;
            state.rejected += Object.values(res.rejected).reduce((a, b) => a + b, 0);
            state.errors += res.error ? 1 : 0;
            log(`✓ ${source.name}: +${res.added}${res.error ? ` (error: ${res.error})` : ""}`);
            await db.update(schema.syncRuns)
                            .set({ sourcesDone: state.sourcesDone, added: state.added, rejected: state.rejected, errors: state.errors })
                            .where(eq(schema.syncRuns.id, run.id));
          }
        };
        await Promise.all(Array.from({ length: Math.min(concurrency, wave.length) }, worker));
      }
      await db.update(schema.syncRuns).set({ status: "done", finishedAt: Date.now() }).where(eq(schema.syncRuns.id, run.id));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db.update(schema.syncRuns).set({ status: "error", finishedAt: Date.now(), message }).where(eq(schema.syncRuns.id, run.id));
      log(`! sync failed: ${message}`);
    } finally {
      state.running = false;
      state.finishedAt = Date.now();
      state.current = [];
    }
    return state;
  })();
  globalSync.__appSyncPromise = work;
  return work;
}

/** Start a sync in the background, or line it up behind the one that is running. */
export function queueSync(opts: Parameters<typeof runSync>[0]): void {
  const go = () => runSync(opts).catch((err) => console.error("[onegoodline] sync failed", err));
  if (getSyncState().running) void globalSync.__appSyncPromise?.then(go);
  else void go();
}

/** Runs left "running" by a crash or a redeploy would otherwise look stuck forever. */
export async function closeInterruptedRuns(): Promise<void> {
  await getDb().update(schema.syncRuns).set({ status: "error", finishedAt: Date.now(), message: "interrupted by a restart" }).where(eq(schema.syncRuns.status, "running"));
}

/* ───────────────────────────── user-added content ───────────────────────────── */

export type AddResult =
  | { kind: "feed"; created: boolean; source: { id: number; name: string } }
  | { kind: "article"; status: "added" | "exists"; essayId: number; title: string };

async function manualSourceFor(url: string, siteName: string | null, userId: string | null): Promise<Source> {
  const db = getDb();
  const host = hostOf(url);
  const feedUrl = `manual:${host}`;
  const existing = await one(db.select().from(schema.sources).where(eq(schema.sources.feedUrl, feedUrl)));
  if (existing) return existing.status === "pruned" ? await reactivate(existing.id) : existing;
  return await returned(db
      .insert(schema.sources)
      .values({ name: siteName?.trim().slice(0, 80) || host, siteUrl: `https://${host}`, feedUrl, kind: "manual", domain: "auto", config: { fallbackDomain: "thinking" }, addedByUserId: userId, createdAt: Date.now() })
      .returning());
}

async function reactivate(sourceId: number): Promise<Source> {
  const row = await returned(getDb().update(schema.sources).set({ status: "active", lastError: null }).where(eq(schema.sources.id, sourceId)).returning());
  invalidateCorpus();
  return row;
}

/** Find an essay already in the library by URL or (normalised) title. Pruned sources don't count. */
async function findEssay(match: { url?: string; title?: string | null }): Promise<{ essayId: number; title: string } | null> {
  const normTitle = match.title ? normalizeTitle(cleanTitle(match.title)) : "";
  const conditions = [
    match.url ? eq(schema.essays.urlKey, urlKey(match.url)) : undefined,
    normTitle.length >= 12 ? eq(schema.essays.normTitle, normTitle) : undefined,
  ].filter((c) => c !== undefined);
  if (!conditions.length) return null;
  const row = await one(getDb()
      .select({ essayId: schema.essays.id, title: schema.essays.title })
      .from(schema.essays)
      .innerJoin(schema.sources, eq(schema.sources.id, schema.essays.sourceId))
      .where(and(or(...conditions), ne(schema.sources.status, "pruned"))));
  return row ?? null;
}

/** The feed a home page advertises: `<link rel="alternate" type="application/rss+xml" href="…">`. */
function advertisedFeed(html: string, pageUrl: string): string | null {
  for (const [tag] of html.slice(0, 200_000).matchAll(/<link\b[^>]*>/gi)) {
    if (!/\brel=["']?alternate/i.test(tag) || !/application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = /\bhref=["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href || /\/comments\//i.test(href)) continue;
    try {
      return new URL(href.replace(/&amp;/g, "&"), pageUrl).toString();
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchForReader(url: string): Promise<FetchResult> {
  let page: FetchResult;
  try {
    page = await fetchText(url);
  } catch (err) {
    if (err instanceof BlockedUrlError) throw err;
    const tooLarge = err instanceof Error && /too large/.test(err.message);
    throw new HttpError(422, tooLarge ? "That page is larger than 5 MB, which is more than One Good Line will read." : explainRejection("fetch-failed", ""));
  }
  if (!page.ok) throw new HttpError(422, explainRejection("fetch-failed", `HTTP ${page.status}`));
  return page;
}

async function registerFeed(feedUrl: string, text: string, userId: string | null): Promise<AddResult> {
  const db = getDb();
  let feed;
  try {
    feed = await parseFeed(text, feedUrl);
  } catch {
    throw new HttpError(422, "That feed couldn’t be read. It may not be valid RSS or Atom.");
  }
  if (feed.entries.length === 0) throw new HttpError(422, "That feed has no entries yet.");
  const host = hostOf(feed.siteUrl ?? feed.entries[0].link) || hostOf(feedUrl);
  const source = await returned(db
      .insert(schema.sources)
      .values({
        name: feed.title?.trim().slice(0, 80) || host,
        siteUrl: feed.siteUrl && /^https?:/i.test(feed.siteUrl) ? feed.siteUrl : `https://${host}`,
        feedUrl,
        kind: "rss",
        domain: "auto",
        config: { fallbackDomain: "thinking" },
        addedByUserId: userId,
        createdAt: Date.now(),
      })
      .returning());
  return { kind: "feed", created: true, source: { id: source.id, name: source.name } };
}

async function knownFeed(feedUrl: string): Promise<AddResult | null> {
  const existing = await one(getDb().select().from(schema.sources).where(eq(schema.sources.feedUrl, feedUrl)));
  if (!existing) return null;
  const revived = existing.status === "pruned";
  if (revived) await reactivate(existing.id);
  return { kind: "feed", created: revived, source: { id: existing.id, name: existing.name } };
}

/**
 * "Add to library", from one pasted link and (for essays and feeds) one request:
 *   - a feed is registered as a shared source, to be synced by the caller;
 *   - a site's home page adds the feed it advertises;
 *   - anything else is parsed, sanitised, gated, embedded and classified as an essay.
 * Throws HttpError(422) with a reason the reader can act on.
 */
export async function addUrl(rawUrl: string, opts: { userId?: string | null } = {}): Promise<AddResult> {
  const checked = await assertPublicHost(rawUrl.trim());
  const userId = opts.userId ?? null;
  const url = cleanUrl(checked.toString()) ?? checked.toString();
  const already = (await knownFeed(checked.toString())) ?? (await knownFeed(url));
  if (already) return already;
  const existing = await findEssay({ url });
  if (existing) return { kind: "article", status: "exists", ...existing };

  const page = await fetchForReader(checked.toString());
  if (looksLikeFeed(page.text)) return await registerFeed(checked.toString(), page.text, userId);
  if (new URL(page.url).pathname === "/") {
    const feedUrl = advertisedFeed(page.text, page.url);
    if (feedUrl) {
      const known = await knownFeed(feedUrl);
      if (known) return known;
      const feed = await fetchForReader((await assertPublicHost(feedUrl)).toString());
      if (looksLikeFeed(feed.text)) return await registerFeed(feedUrl, feed.text, userId);
    }
  }

  if (!/html/i.test(page.contentType) && !/^\s*</.test(page.text)) throw new HttpError(422, explainRejection("not-an-essay", `content-type ${page.contentType}`));
  const extracted = extractFromPage(page.text, page.url);
  if (!extracted) throw new HttpError(422, explainRejection("extract-failed", ""));
  const canonical = extracted.canonicalUrl && hostOf(extracted.canonicalUrl) === hostOf(page.url) ? extracted.canonicalUrl : cleanUrl(page.url) ?? url;
  const dupe = await findEssay({ url: canonical, title: extracted.title });
  if (dupe) return { kind: "article", status: "exists", ...dupe };

  const source = await manualSourceFor(canonical, extracted.siteName, userId);
  const known = await loadKnown();
  known.skipped.delete(urlKey(canonical)); // an explicit request always gets a fresh attempt
  const outcome = await processEntry(
    { ...source, config: { ...(source.config ?? {}), minWords: config.ingest.minWords } },
    { link: canonical, title: extracted.title, author: extracted.byline, publishedAt: extracted.publishedAt, contentHtml: null, hasAudio: false },
    known,
    page,
  );
  if (outcome.status === "rejected" && outcome.reason !== "duplicate") throw new HttpError(422, explainRejection(outcome.reason, outcome.detail));
  const row =
    outcome.status === "added"
      ? await one(getDb().select({ essayId: schema.essays.id, title: schema.essays.title }).from(schema.essays).where(eq(schema.essays.id, outcome.essayId)))
      : await findEssay({ url: canonical, title: extracted.title });
  if (!row) throw new HttpError(422, explainRejection("extract-failed", ""));
  return { kind: "article", status: outcome.status === "added" ? "added" : "exists", ...row };
}

export async function corpusCounts(): Promise<{ essays: number; sources: number }> {
  const db = getDb();
  const essays = (await one(db.select({ n: sql<number>`count(*)::int` }).from(schema.essays)))?.n ?? 0;
  const sources = (await one(db.select({ n: sql<number>`count(*)::int` }).from(schema.sources).where(eq(schema.sources.status, "active"))))?.n ?? 0;
  return { essays, sources };
}
