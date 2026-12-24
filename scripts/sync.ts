/**
 * Background refresh for cron/systemd timers: pulls new essays from every
 * active source. Exits non-zero if the run fails or no source could be read, so GitHub sends an email.
 * Example crontab line (every 30 minutes):
 *   0,30 * * * *  cd /srv/spark && npm run -s sync >> data/sync.log 2>&1
 */
import { closeDb, openDb } from "@/db";
import { config } from "@/lib/config";
import { addClassics } from "@/lib/ingest/classics";
import { corpusCounts, runSync } from "@/lib/ingest/pipeline";
import { trimLibrary } from "@/lib/ingest/trim";

/**
 * Logs of a public repository are public, and GitHub only hides the connection string where it appears whole.
 * Database errors name the server or the project on their own, so only the message is printed, with those taken out.
 */
function safe(err: unknown): string {
  const messages: string[] = [];
  for (let e = err; e; e = (e as Error).cause) messages.push(e instanceof Error ? e.message || e.name : String(e));
  const [, user = "", password = "", server = ""] = /^[a-z]+:\/\/([^:@]*):?(.*)@([^@/?]*)/.exec(config.databaseUrl ?? "") ?? [];
  const hidden = [password, server.replace(/:\d+$/, ""), user, user.split(".")[1] ?? ""].filter((s) => s.length > 3 && s !== "postgres");
  return hidden.reduce((text, s) => text.replaceAll(s, "[hidden]"), messages.join("\nCaused by: ")).replace(/\b\d{1,3}(\.\d{1,3}){3}\b|\b[0-9a-f]{1,4}(:[0-9a-f]{0,4}){3,7}/gi, "[hidden]");
}

function fail(err: unknown): never {
  console.error(safe(err));
  process.exit(1);
}

process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);

async function main() {
  await openDb();
  const started = new Date().toISOString();
  const classics = await addClassics();
  if (classics) console.log(`Added ${classics} classic essays`);
  const state = await runSync({ trigger: "cli-sync", onEvent: (m) => (process.env.VERBOSE ? console.log("  " + m) : undefined) });
  const room = await trimLibrary();
  if (room.removed) console.log(`Library near its size limit: removed ${room.removed} old preview essays nobody had touched`);
  if (room.over) console.log(`Library over its size limit by ${Math.ceil(room.over / 1024 / 1024)} MB, and nothing left that may be removed`);
  const counts = await corpusCounts();
  console.log(`[${started}] sync: +${state.added} essays, ${state.rejected} rejected, ${state.errors} errors; corpus ${counts.essays} essays / ${counts.sources} sources`);
  await closeDb();
  // A run that stops early never reaches its last source.
  if (state.sourcesDone < state.sourcesTotal) fail(state.log.at(-1) ?? "The sync stopped early");
  if (state.sourcesTotal > 0 && state.errors >= state.sourcesTotal) fail("No source could be read");
  process.exit(0);
}

main().catch(fail);
