import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, one, schema } from "@/db";
import { siteUrl } from "@/lib/brand";
import { inksOf, lineSegments, ruling, type CoverSeed } from "@/lib/cover";
import { getToday } from "@/lib/day";
import { getSettings } from "@/lib/settings";
import { getSlate } from "@/lib/taste";

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

/** A new key replaces the old one, so making a new widget switches off a lost one. */
export async function createWidgetKey(userId: string): Promise<string> {
  const key = randomBytes(24).toString("base64url");
  const row = { keyHash: hash(key), createdAt: Date.now() };
  await getDb().insert(schema.widgetKeys).values({ userId, ...row }).onConflictDoUpdate({ target: schema.widgetKeys.userId, set: row });
  return key;
}

export async function removeWidgetKey(userId: string): Promise<void> {
  await getDb().delete(schema.widgetKeys).where(eq(schema.widgetKeys.userId, userId));
}

export async function widgetOwner(key: string | null | undefined): Promise<string | null> {
  if (!key || key.length > 100) return null;
  return (await one(getDb().select({ userId: schema.widgetKeys.userId }).from(schema.widgetKeys).where(eq(schema.widgetKeys.keyHash, hash(key)))))?.userId ?? null;
}

/** The cover as numbers in a one-by-one box, which the widget stretches to whatever size it is given. */
function drawing(seed: CoverSeed) {
  const inks = inksOf(seed.domain);
  const round = (v: number) => Math.round(v * 1000) / 1000;
  const line = (at?: number, swing?: number) => lineSegments(seed.shape, { width: 1, height: 1 }, at, swing).segments.map((s) => s.flat().map(round));
  return {
    ground: inks.ground,
    on: inks.on,
    bright: inks.line,
    rule: inks.rule,
    line: line(),
    rules: ruling(13).filter((r) => !r.bright).map((r) => ({ at: round(r.at), line: line(r.at, r.swing) })),
  };
}

export async function widgetData(userId: string) {
  const settings = await getSettings(userId);
  const [today, slate] = await Promise.all([getToday(userId, settings.tz), getSlate({ userId, window: settings.window, limit: 1, readable: true })]);
  const pick = slate.items[0];
  const kept = today.week[6].essay;
  const seed = kept ?? pick ?? null;
  return {
    day: today.day,
    run: today.run.current,
    rest: today.run.rest,
    done: today.week[6].state === "kept",
    line: today.line?.text ?? null,
    essay: pick ? { title: pick.title, by: pick.author ?? pick.sourceName, minutes: pick.readMinutes } : null,
    cover: seed ? drawing(seed) : null,
    week: today.week.map((c) => ({ state: c.state, line: c.essay ? drawing(c.essay).line : null })),
    url: `${siteUrl()}${pick && today.week[6].state !== "kept" ? `/essays/${pick.id}?w=${settings.window}` : "/"}`,
  };
}
