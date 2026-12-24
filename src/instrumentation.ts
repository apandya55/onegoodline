/**
 * Runs once when the server process starts (not during `next build`).
 * On an empty database (fresh Docker volume) it registers the seed sources and
 * fills the library in the background; SYNC_INTERVAL_MIN keeps it fresh
 * on hosts without cron (Railway, Fly).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { bootstrap } = await import("@/lib/bootstrap");
  await bootstrap();
}
