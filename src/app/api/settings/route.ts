import { and, eq } from "drizzle-orm";
import { getDb, one, schema } from "@/db";
import { json, requireUser, route } from "@/lib/api";
import { getSettings, SettingsPatch, updateSettings } from "@/lib/settings";

/** `readerSaved` is false until they choose a look themselves, so a default never overrides the device's dark mode. */
export const GET = route(async ({ user }) => {
  const me = requireUser(user);
  const saved = await one(getDb().select({ key: schema.userSettings.key }).from(schema.userSettings).where(and(eq(schema.userSettings.userId, me.id), eq(schema.userSettings.key, "reader"))));
  return json({ settings: await getSettings(me.id), readerSaved: !!saved });
});

export const PUT = route(async ({ req, user }) => {
  const me = requireUser(user);
  return json({ settings: await updateSettings(me.id, SettingsPatch.parse(await req.json())) });
});
