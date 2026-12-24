import { timingSafeEqual } from "node:crypto";
import { HttpError, json, route } from "@/lib/api";
import { getSyncState, runSync } from "@/lib/ingest/pipeline";

function secretMatches(given: string | null): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Scheduled feed refresh for hosts with an HTTP cron (Railway, Fly, GitHub Actions, cron-job.org).
 * Send `Authorization: Bearer $CRON_SECRET`. Returns at once; the sync runs in the background and
 * records per-source health (last_synced_at, last_error, new count) as it goes.
 */
export const POST = route(({ req }) => {
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-cron-secret");
  if (!secretMatches(bearer)) throw new HttpError(401, "Missing or wrong cron secret");
  const already = getSyncState().running;
  if (!already) void runSync({ trigger: "cron" }).catch((err) => console.error("[onegoodline] cron sync failed", err));
  return json({ started: !already, sync: getSyncState() }, { status: 202 });
});
