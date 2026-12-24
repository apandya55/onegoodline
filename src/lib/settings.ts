import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";

export const ReaderPrefs = z.object({
  theme: z.enum(["light", "paper", "dark"]).default("light"),
  font: z.enum(["serif", "sans"]).default("serif"),
  size: z.number().min(15).max(26).default(19),
});
export type ReaderPrefs = z.infer<typeof ReaderPrefs>;

const READER_DEFAULTS: ReaderPrefs = { theme: "light", font: "serif", size: 19 };
const WindowKey = z.enum(["5", "10", "20", "any"]);
const DiscoveryKey = z.enum(["focused", "balanced", "wildcard"]);

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** When this reader wants to hear from us, on their own clock. Null is off. */
export const NudgePrefs = z.object({
  morning: Time.nullable().default("08:10"),
  evening: Time.nullable().default("20:30"),
  sunday: z.boolean().default(true),
});
export type NudgePrefs = z.infer<typeof NudgePrefs>;
export const NUDGE_DEFAULTS: NudgePrefs = { morning: "08:10", evening: "20:30", sunday: true };

/** `.catch` per key: one unreadable value falls back alone instead of resetting everything. */
export const SettingsSchema = z.object({
  window: WindowKey.default("10").catch("10"),
  reader: ReaderPrefs.default(READER_DEFAULTS).catch(READER_DEFAULTS),
  calibration: z.enum(["pending", "done", "skipped"]).default("pending").catch("pending"),
  discovery: DiscoveryKey.default("balanced").catch("balanced"),
  /** Opt-in: AI-written book briefs on Home and their own page. */
  aiBooks: z.boolean().default(false).catch(false),
  nudges: NudgePrefs.default(NUDGE_DEFAULTS).catch(NUDGE_DEFAULTS),
  /** The reader's time zone, for work done while they are away (nudges, the widget). */
  tz: z.string().nullable().default(null).catch(null),
  /** When they last opened the app, to the hour. */
  seenAt: z.number().default(0).catch(0),
});
export type Settings = z.infer<typeof SettingsSchema>;

/**
 * What a reader may change, and only the keys they send. This can't be `SettingsSchema.partial()`:
 * zod 4 still fills in defaults for missing keys there, so saving one setting would reset the rest.
 */
export const SettingsPatch = z.object({ window: WindowKey, reader: ReaderPrefs, discovery: DiscoveryKey, aiBooks: z.boolean(), nudges: NudgePrefs }).partial().strict();

export async function getSettings(userId: string): Promise<Settings> {
  const rows = await getDb().select().from(schema.userSettings).where(eq(schema.userSettings.userId, userId));
  const raw: Record<string, unknown> = {};
  for (const r of rows) raw[r.key] = r.value;
  return SettingsSchema.parse(raw);
}

export async function updateSettings(userId: string, patch: Partial<Settings>): Promise<Settings> {
  const merged = SettingsSchema.parse({ ...(await getSettings(userId)), ...patch });
  const now = Date.now();
  const rows = (Object.keys(patch) as Array<keyof Settings>).map((key) => ({ userId, key, value: merged[key], updatedAt: now }));
  if (rows.length) {
    await getDb()
      .insert(schema.userSettings)
      .values(rows)
      .onConflictDoUpdate({ target: [schema.userSettings.userId, schema.userSettings.key], set: { value: sql`excluded.value`, updatedAt: now } });
  }
  return merged;
}
