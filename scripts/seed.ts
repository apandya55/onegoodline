/**
 * Initial corpus build: register the seed sources, then fetch, clean, gate and
 * embed real essays from every one. Safe to re-run: known URLs are skipped.
 *   npm run seed                 # default: up to ~8–12 new essays per source
 *   MAX_NEW_PER_SOURCE=15 npm run seed
 */
import { closeDb, openDb } from "@/db";
import { addClassics } from "@/lib/ingest/classics";
import { corpusCounts, runSync, upsertSeedSources } from "@/lib/ingest/pipeline";

async function main() {
  await openDb();
  const n = await upsertSeedSources();
  console.log(`Registered ${n} seed sources. Fetching essays (first run downloads the 23 MB embedding model)…`);
  const t0 = Date.now();
  const classics = await addClassics();
  if (classics) console.log(`Added ${classics} classic essays`);
  const state = await runSync({ trigger: "cli-seed", concurrency: 4, onEvent: (m) => console.log("  " + m) });
  const counts = await corpusCounts();
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(0)}s: +${state.added} essays, ${state.rejected} rejected by the quality gate, ${state.errors} source errors.`);
  console.log(`Corpus: ${counts.essays} essays from ${counts.sources} active sources.`);
  await closeDb();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
