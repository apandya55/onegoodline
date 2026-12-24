import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, one } from "@/db";
import { getCorpus } from "@/lib/corpus";
import { SIGNAL_WEIGHTS, signalOf } from "@/lib/recommender";
import { getSettings, updateSettings } from "@/lib/settings";

export const GuestSignals = z
  .array(
    z.object({
      essayId: z.number().int().positive(),
      reaction: z.enum(["forgettable", "worth", "sparked"]).nullable().default(null),
      bailed: z.boolean().default(false),
      maxScroll: z.number().min(0).max(1).default(0),
      saved: z.boolean().default(false),
      at: z.number().int().positive(),
    }),
  )
  .max(300);

/**
 * Import what a visitor did before signing up. Rows the account already has win, so this is safe
 * to call again (and on sign-in).
 */
export async function mergeGuestHistory(userId: string, signals: z.infer<typeof GuestSignals>, now = Date.now()): Promise<{ merged: number; informative: number }> {
  const corpus = await getCorpus();
  const db = getDb();
  let merged = 0;
  let informative = 0;
  await db.transaction(async (tx) => {
        for (const g of signals) {
          if (!corpus.index.has(g.essayId)) continue;
          const exists = await one(tx
                  .select({ id: schema.interactions.id })
                  .from(schema.interactions)
                  .where(and(eq(schema.interactions.userId, userId), eq(schema.interactions.essayId, g.essayId))));
          if (exists) continue;
          const at = Math.min(g.at, now);
          const rating = g.bailed ? SIGNAL_WEIGHTS.bailed : g.reaction ? SIGNAL_WEIGHTS[g.reaction] : null;
          await tx.insert(schema.interactions)
                    .values({
                      userId,
                      essayId: g.essayId,
                      maxScroll: g.maxScroll,
                      rating,
                      reaction: g.bailed ? null : g.reaction,
                      bailed: g.bailed,
                      saved: g.saved,
                      openedAt: at,
                      lastActiveAt: at,
                      finishedAt: g.maxScroll >= 0.9 ? at : null,
                      ratedAt: rating === null ? null : at,
                      createdAt: at,
                      updatedAt: at,
                    });
          merged++;
          if (signalOf({ ...g, calibrated: false, updatedAt: at })) informative++;
        }
      });
  // Only real taste signals (a reaction, a swap, a finished read) stand in for calibration; a bare page-open doesn't.
  if (informative && (await getSettings(userId)).calibration === "pending") await updateSettings(userId, { calibration: "done" });
  return { merged, informative };
}
