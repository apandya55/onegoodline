import { addClassics } from "@/lib/ingest/classics";
import { sql } from "drizzle-orm";
import { one, openDb, schema } from "@/db";
import { getCorpus } from "@/lib/corpus";
import { warmEmbedder } from "@/lib/embeddings";
import { nudgeEveryone } from "@/lib/nudges";
import { pushAvailable } from "@/lib/push";
import { closeInterruptedRuns, runSync, upsertSeedSources } from "@/lib/ingest/pipeline";

export async function bootstrap(): Promise<void> {
  // Without a database there is nothing to serve. Next would stay up and answer every request with an error, so stop
  // here: the host starts the site again, or keeps the old version if this is a new deploy.
  const db = await openDb().catch((err) => {
    console.error("[onegoodline] can't open the database, stopping:", err instanceof Error ? (err.cause ?? err) : err);
    process.exit(1);
  });
  try {
    await closeInterruptedRuns();
    if (process.env.WARM_MODEL !== "0") void warmEmbedder();
    const sources = (await one(db.select({ n: sql<number>`count(*)::int` }).from(schema.sources)))?.n ?? 0;
    // The first visitor after a sleep is already waiting for this, so it starts before they ask.
    if (sources) void getCorpus().catch(() => undefined);
    if (sources === 0 && process.env.AUTO_SEED !== "0") {
      console.log("[onegoodline] empty library: registering seed sources and fetching essays in the background");
      await upsertSeedSources();
      void addClassics().then(() => runSync({ trigger: "auto-seed", concurrency: 4 })).then((s) => console.log(`[onegoodline] seed finished: +${s.added} essays`));
    }
    const every = Number(process.env.SYNC_INTERVAL_MIN ?? 0);
    if (every > 0) {
      setInterval(() => void runSync({ trigger: "interval" }).catch((e) => console.error("[onegoodline] sync failed", e)), every * 60_000).unref();
      console.log(`[onegoodline] syncing feeds every ${every} minutes`);
    }
    if (pushAvailable()) setInterval(() => void nudgeEveryone().catch((e) => console.error("[onegoodline] nudges failed", e)), 60_000).unref();
  } catch (err) {
    console.error("[onegoodline] bootstrap failed", err);
  }
}
