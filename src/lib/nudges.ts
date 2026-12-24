import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { NudgeKind } from "@/db/schema";
import { shorten } from "@/lib/cloze";
import { getToday, keptSince } from "@/lib/day";
import { nextLookback } from "@/lib/lookback";
import { pushAvailable, pushTo, type PushMessage } from "@/lib/push";
import { getSettings, type NudgePrefs } from "@/lib/settings";
import { addDays, readerDay } from "@/lib/streak";
import { getSlate } from "@/lib/taste";

const DAY = 86_400_000;
/** A nudge goes out within this long of its time, so a restarted server catches up but never sends at midnight. */
const WINDOW_MIN = 120;
export const QUIET_AFTER = 3;

export interface NudgeState {
  now: number;
  /** Minutes past midnight, and day of the week (0 is Sunday), on the reader's clock. */
  minutes: number;
  weekday: number;
  dayKept: boolean;
  /** Days kept in the last seven. */
  weekKept: number;
  sentToday: ReadonlySet<NudgeKind>;
  /** Nudges sent since they last opened the app. */
  ignored: number;
  lastSentAt: number | null;
}

/** Which nudge is due right now, if any. Two a day at most, none once the day is done, one a week if they are being ignored. */
export function nudgeDue(prefs: NudgePrefs, s: NudgeState): NudgeKind | null {
  const due = (time: string | null) => {
    if (!time) return false;
    const [h, m] = time.split(":").map(Number);
    return s.minutes >= h * 60 + m && s.minutes < h * 60 + m + WINDOW_MIN;
  };
  if (s.dayKept) return null;
  const quiet = s.ignored >= QUIET_AFTER;
  if (quiet && s.lastSentAt !== null && s.now - s.lastSentAt < 7 * DAY - 3 * 3_600_000) return null;
  const morningSent = s.sentToday.has("morning") || s.sentToday.has("sunday");
  if (due(prefs.morning) && !morningSent) return prefs.sunday && s.weekday === 0 && s.weekKept > 0 ? "sunday" : "morning";
  // The weekly one is the morning one, unless they only want evenings.
  if ((!quiet || !prefs.morning) && due(prefs.evening) && !s.sentToday.has("evening")) return "evening";
  return null;
}

export function localClock(now: number, tz: string | null): { minutes: number; weekday: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz ?? "UTC", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((p) => [p.type, p.value]));
  return { minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday) };
}

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(" ", n - 1))}…`);

/** Every nudge says something worth reading on its own: a title and a time, or a line they kept. */
export async function compose(userId: string, kind: NudgeKind, today: string): Promise<PushMessage | null> {
  if (kind === "sunday") {
    const lines = await keptSince(userId, addDays(today, -7), addDays(today, -1));
    if (!lines.length) return null;
    return { title: lines.length === 1 ? "The line you kept this week" : `The ${lines.length} lines you kept this week`, body: `“${clip(lines[0].text, 130)}”`, url: "/line", tag: "onegoodline-day" };
  }
  if (kind === "morning") {
    const settings = await getSettings(userId);
    const pick = (await getSlate({ userId, window: settings.window, limit: 1, readable: true })).items[0];
    if (!pick) return null;
    return { title: `${pick.title}, ${pick.readMinutes} min`, body: clip(pick.excerpt, 140), url: `/essays/${pick.id}?w=${settings.window}`, tag: "onegoodline-day" };
  }
  const old = await nextLookback(userId);
  if (old) return { title: "Today is still open", body: `You kept this ${old.daysAgo === 1 ? "yesterday" : `${old.daysAgo} days ago`}: “${clip(shorten(old.text), 120)}”`, url: "/", tag: "onegoodline-day" };
  const { run } = await getToday(userId, null);
  return { title: "Today is still open", body: run.current > 1 ? `One line makes it ${run.current + 1} days in a row. Five minutes will do.` : "One short essay, one line kept. Five minutes will do.", url: "/", tag: "onegoodline-day" };
}

/** Checks one reader and sends what is due. The log row goes in first, so two servers can't both send. */
export async function nudgeReader(userId: string, now = Date.now()): Promise<NudgeKind | null> {
  const settings = await getSettings(userId);
  if (!settings.nudges.morning && !settings.nudges.evening) return null;
  const day = readerDay(now, settings.tz);
  const [log, today] = await Promise.all([
    getDb().select().from(schema.nudges).where(eq(schema.nudges.userId, userId)).orderBy(desc(schema.nudges.sentAt)).limit(20),
    getToday(userId, settings.tz, now),
  ]);
  const kind = nudgeDue(settings.nudges, {
    now,
    ...localClock(now, settings.tz),
    dayKept: today.week[6].state === "kept",
    weekKept: today.week.slice(0, 6).filter((c) => c.state === "kept").length,
    sentToday: new Set(log.filter((l) => l.day === day).map((l) => l.kind)),
    ignored: log.filter((l) => l.sentAt > settings.seenAt).length,
    lastSentAt: log[0]?.sentAt ?? null,
  });
  if (!kind) return null;
  const message = await compose(userId, kind, day);
  if (!message) return null;
  // Writing it can take a while, and they may have kept a line meanwhile.
  if ((await getToday(userId, settings.tz, now)).week[6].state === "kept") return null;
  const claimed = await getDb().insert(schema.nudges).values({ userId, day, kind, sentAt: now }).onConflictDoNothing().returning();
  if (!claimed.length) return null;
  // Pointless once their day is over at 3 in the morning.
  const left = (3 * 60 - localClock(now, settings.tz).minutes + 1440) % 1440;
  await pushTo(userId, message, Math.min(4 * 3600, left * 60));
  return kind;
}

let ticking = false;

/** Runs every minute inside the server. */
export async function nudgeEveryone(now = Date.now()): Promise<void> {
  if (ticking || !pushAvailable()) return;
  ticking = true;
  try {
    for (const { userId } of await getDb().selectDistinct({ userId: schema.pushSubscriptions.userId }).from(schema.pushSubscriptions)) {
      await nudgeReader(userId, now).catch((err) => console.error("[onegoodline] nudge failed", err));
    }
  } finally {
    ticking = false;
  }
}
