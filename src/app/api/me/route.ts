import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, one, returned, schema } from "@/db";
import { json, requireUser, route } from "@/lib/api";
import { isPublicSite } from "@/lib/access";
import { signInProviders } from "@/lib/auth";
import { briefsAvailable } from "@/lib/briefs";
import { HttpError } from "@/lib/errors";
import { handleProblem, isStandIn, normalizeHandle } from "@/lib/handle";
import { isOwner } from "@/lib/owner";
import { PROVIDER_IDS } from "@/lib/providers";
import { getSettings } from "@/lib/settings";

/** The account behind the header and the account page. `briefs` says whether this site can write them at all. */
export const GET = route(async ({ user }) => {
  if (!user) return json({ user: null, canAdd: !isPublicSite() });
  const [row, owner, settings, logins] = await Promise.all([
    one(getDb().select({ isPublicShelf: schema.user.isPublicShelf }).from(schema.user).where(eq(schema.user.id, user.id))),
    isOwner(user.id),
    getSettings(user.id),
    getDb().select({ id: schema.account.providerId }).from(schema.account).where(eq(schema.account.userId, user.id)),
  ]);
  const has = (id: string) => logins.some((l) => l.id === id);
  const offered = signInProviders();
  const providers = PROVIDER_IDS.filter((id) => offered.includes(id) || has(id)).map((id) => ({ id, connected: has(id) }));
  return json({ user: { ...user, isPublicShelf: row?.isPublicShelf ?? false, owner, hasPassword: has("credential"), providers, aiBooks: settings.aiBooks && briefsAvailable() }, briefs: briefsAvailable(), canAdd: owner || !isPublicSite() });
});

const Body = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  bio: z.string().trim().max(160).nullable().optional(),
  isPublicShelf: z.boolean().optional(),
  handle: z.string().max(40).transform(normalizeHandle).optional(),
});

export const PATCH = route(async ({ req, user }) => {
  const me = requireUser(user);
  const patch = Body.parse(await req.json());
  if (patch.handle !== undefined) {
    if (!isStandIn(me.handle)) throw new HttpError(400, "Your handle is already chosen, and links to your shelf depend on it");
    const problem = handleProblem(patch.handle);
    if (problem) throw new HttpError(400, problem);
    if (await one(getDb().select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.handle, patch.handle)))) throw new HttpError(400, "That handle is taken");
  }
  const u = await returned(getDb().update(schema.user).set({ ...patch, updatedAt: new Date() }).where(eq(schema.user.id, me.id)).returning());
  return json({ user: { id: u.id, name: u.name, handle: u.handle, bio: u.bio, isPublicShelf: u.isPublicShelf } });
});
