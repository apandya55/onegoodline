import { and, eq } from "drizzle-orm";
import { getDb, schema, one, returned } from "@/db";
import type { Interaction, Reaction } from "@/db/schema";
import { HttpError, notFound } from "@/lib/errors";
import { getSlate, type Card } from "@/lib/taste";
import type { TimeWindow } from "@/lib/recommender";

export const REACTION_RATING: Record<Reaction, number> = { forgettable: -0.5, worth: 1.0, sparked: 2.5 };
export const BAIL_RATING = -1;

async function essayExists(essayId: number): Promise<boolean> {
  return !!(await one(getDb().select({ id: schema.essays.id }).from(schema.essays).where(eq(schema.essays.id, essayId))));
}

export async function getInteraction(userId: string, essayId: number): Promise<Interaction | null> {
  return (
    (await one(getDb()
            .select()
            .from(schema.interactions)
            .where(and(eq(schema.interactions.userId, userId), eq(schema.interactions.essayId, essayId))))) ?? null
  );
}

/** Upsert the (user, essay) row and apply a patch atomically, even when two requests arrive at once. */
async function upsert(userId: string, essayId: number, patch: (current: Interaction) => Partial<Interaction>): Promise<Interaction> {
  if (!(await essayExists(essayId))) throw notFound("Essay not found");
  return getDb().transaction(async (tx) => {
    const now = Date.now();
    const mine = and(eq(schema.interactions.userId, userId), eq(schema.interactions.essayId, essayId));
    await tx.insert(schema.interactions).values({ userId, essayId, createdAt: now, updatedAt: now }).onConflictDoNothing();
    const current = await returned(tx.select().from(schema.interactions).where(mine).for("update"));
    return returned(tx.update(schema.interactions).set({ ...patch(current), updatedAt: now }).where(mine).returning());
  });
}

export async function recordOpen(userId: string, essayId: number): Promise<Interaction> {
  const now = Date.now();
  return await upsert(userId, essayId, (c) => ({ openedAt: c.openedAt ?? now, lastActiveAt: now }));
}

export interface ProgressInput {
  activeSecondsDelta?: number;
  maxScroll?: number;
  anchorBlock?: number | null;
  anchorOffset?: number | null;
}

export async function recordProgress(userId: string, essayId: number, p: ProgressInput): Promise<Interaction> {
  const now = Date.now();
  return await upsert(userId, essayId, (c) => {
      // Heartbeats arrive every ~15 s; clamp so a stuck client can't inflate reading time.
      const delta = Math.max(0, Math.min(120, Math.round(p.activeSecondsDelta ?? 0)));
      const maxScroll = Math.max(c.maxScroll ?? 0, Math.max(0, Math.min(1, p.maxScroll ?? 0)));
      return {
        openedAt: c.openedAt ?? now,
        lastActiveAt: now,
        activeSeconds: (c.activeSeconds ?? 0) + delta,
        maxScroll,
        finishedAt: c.finishedAt ?? (maxScroll >= 0.9 ? now : null),
        ...(p.anchorBlock !== undefined ? { anchorBlock: p.anchorBlock, anchorOffset: p.anchorOffset ?? 0 } : {}),
      };
    });
}

export async function recordReaction(userId: string, essayId: number, reaction: Reaction): Promise<Interaction> {
  const now = Date.now();
  return await upsert(userId, essayId, (c) => ({
      reaction,
      rating: REACTION_RATING[reaction],
      bailed: false,
      ratedAt: now,
      openedAt: c.openedAt ?? now,
      lastActiveAt: now,
      finishedAt: c.finishedAt ?? now,
      // Only sparked essays can sit on a public shelf.
      isPublic: reaction === "sparked" ? (c.isPublic ?? false) : false,
    }));
}

/**
 * "Not clicking? Swap": logs the negative signal, which immediately reshapes the
 * reader's negative centroid, then returns the best remaining match for the same window.
 */
export async function recordBail(userId: string, essayId: number, window: TimeWindow): Promise<{ interaction: Interaction; next: Card | null }> {
  const now = Date.now();
  const interaction = await upsert(userId, essayId, (c) => ({
      bailed: true,
      rating: BAIL_RATING,
      reaction: null,
      isPublic: false,
      ratedAt: now,
      openedAt: c.openedAt ?? now,
      lastActiveAt: now,
    }));
  const slate = await getSlate({ userId, window, exclude: [essayId], limit: 1, readable: true });
  return { interaction, next: slate.items[0] ?? null };
}

export async function setSaved(userId: string, essayId: number, saved: boolean): Promise<Interaction> {
  return await upsert(userId, essayId, () => ({ saved }));
}

export async function setShelfVisibility(userId: string, essayId: number, isPublic: boolean): Promise<Interaction> {
  const current = await getInteraction(userId, essayId);
  if (isPublic && current?.reaction !== "sparked") throw new HttpError(409, "Only essays you marked Sparked can go on your shelf");
  return await upsert(userId, essayId, () => ({ isPublic }));
}

export async function setCalibration(userId: string, essayIds: number[]): Promise<number> {
  for (const id of essayIds.slice(0, 5)) await upsert(userId, id, () => ({ calibrated: true }));
  return essayIds.length;
}
