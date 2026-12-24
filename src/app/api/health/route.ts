import { sql } from "drizzle-orm";
import { getDb, one, schema } from "@/db";
import { json, route } from "@/lib/api";
import { embedderStatus } from "@/lib/embeddings";
import { getSyncState } from "@/lib/ingest/pipeline";

const DB_WAIT_MS = 3000;

async function library() {
  const db = getDb();
  const syncable = sql`${schema.sources.kind} in ('rss','sitemap')`;
  const [sources, essays] = await Promise.all([
    one(db.select({ active: sql<number>`(count(*) filter (where ${schema.sources.status} = 'active' and ${syncable}))::int`, lastSync: sql<number | null>`max(${schema.sources.lastSyncedAt})::float8` }).from(schema.sources)),
    one(db.select({ n: sql<number>`count(*)::int` }).from(schema.essays)),
  ]);
  return { active: sources?.active ?? 0, lastSyncedAt: sources?.lastSync ?? null, essays: essays?.n ?? 0 };
}

// One look at a time, so checks don't pile up on the few connections while the database is slow.
let looking: ReturnType<typeof library> | undefined;

/**
 * For the host's health check. Render restarts the site when this fails, or takes over five seconds, for a minute.
 * A restart can't bring the database back, so a database problem is reported with a 200 and `db: "error"`.
 * The server never starts without a database, so a new deploy that can't reach one still fails.
 */
export const GET = route(async () => {
  let found: Awaited<ReturnType<typeof library>> | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    looking ??= library().finally(() => (looking = undefined));
    const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("The database took too long to answer")), DB_WAIT_MS)));
    found = await Promise.race([looking, late]);
  } catch (err) {
    console.error("[onegoodline] health check: database problem:", err instanceof Error ? err.message : err);
  } finally {
    clearTimeout(timer);
  }
  return json({
    status: found ? "ok" : "error",
    db: found ? "ok" : "error",
    ...(found && { feeds: { active: found.active, lastSyncedAt: found.lastSyncedAt, syncing: getSyncState().running }, essays: { embedded: found.essays } }),
    model: embedderStatus(),
    uptimeSeconds: Math.round(process.uptime()),
  });
}, { limited: false }); // The host restarts the site when this fails, so it never says "slow down".
