import { z } from "zod";
import { json, rateLimit, requireUser, route } from "@/lib/api";
import { closeDay, closeGuestDay } from "@/lib/day";
import { createHighlight, highlightsFor } from "@/lib/ideas";
import { fromBuffer } from "@/lib/vector";

export const GET = route(async ({ req, user }) => {
  const essayId = z.coerce.number().int().positive().parse(new URL(req.url).searchParams.get("essayId"));
  return json({ highlights: user ? await highlightsFor(user.id, essayId) : [] });
});

const Body = z.object({
  essayId: z.number().int().positive(),
  quote: z.string().trim().min(1).max(4000),
  note: z.string().trim().max(4000).nullable().optional(),
  startOffset: z.number().int().min(0),
  endOffset: z.number().int().min(1),
  prefix: z.string().max(200).optional(),
  suffix: z.string().max(200).optional(),
  /** When a visitor kept it, before they had an account. */
  keptAt: z.number().int().positive().optional(),
});

export const POST = route(async ({ req, user, tz }) => {
  const me = requireUser(user);
  rateLimit(`write:${me.id}`, 300);
  const { keptAt, ...input } = Body.parse(await req.json());
  const now = Date.now();
  const at = Math.min(keptAt ?? now, now);
  const highlight = await createHighlight(me, input, keptAt ? at : undefined);
  const line = { essayId: highlight.essayId, highlightId: highlight.id, text: highlight.quote, vec: fromBuffer(highlight.embedding) };
  const closed = keptAt ? await closeGuestDay(me.id, tz, line, at, now) : await closeDay(me.id, tz, line, now);
  return json({ highlight, closed }, { status: 201 });
});
