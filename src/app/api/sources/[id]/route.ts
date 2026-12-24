import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, one } from "@/db";
import { forbidden, intParam, json, notFound, rateLimit, requireUser, route } from "@/lib/api";
import { invalidateCorpus } from "@/lib/corpus";
import { isPublicSite } from "@/lib/site-mode";
import { isOwner } from "@/lib/owner";

const Body = z.object({ preference: z.enum(["neutral", "boost", "mute"]) });

/** Boost or mute a source for this reader only. */
export const PATCH = route<{ id: string }>(async ({ req, params, user }) => {
  const me = requireUser(user);
  rateLimit(`sources:${me.id}`, 300);
  const sourceId = intParam(params.id);
  const { preference } = Body.parse(await req.json());
  const db = getDb();
  if (!(await one(db.select({ id: schema.sources.id }).from(schema.sources).where(eq(schema.sources.id, sourceId))))) throw notFound("Source not found");
  await db.insert(schema.userSourcePrefs)
        .values({ userId: me.id, sourceId, preference, updatedAt: Date.now() })
        .onConflictDoUpdate({ target: [schema.userSourcePrefs.userId, schema.userSourcePrefs.sourceId], set: { preference, updatedAt: Date.now() } });
  return json({ sourceId, preference });
});

/**
 * Take a source out of the library for everyone: only the owner can do this online.
 * It is pruned, not deleted, so other readers keep their highlights and notes; adding the link again restores it.
 */
export const DELETE = route<{ id: string }>(async ({ params, user }) => {
  const me = requireUser(user);
  rateLimit(`sources:${me.id}`, 300);
  const sourceId = intParam(params.id);
  const db = getDb();
  const source = await one(db.select({ id: schema.sources.id, addedBy: schema.sources.addedByUserId }).from(schema.sources).where(eq(schema.sources.id, sourceId)));
  if (!source) throw notFound("Source not found");
  if ((isPublicSite() || source.addedBy !== me.id) && !(await isOwner(me.id))) throw forbidden();
  await db.update(schema.sources).set({ status: "pruned" }).where(eq(schema.sources.id, sourceId));
  invalidateCorpus();
  return json({ ok: true });
});
