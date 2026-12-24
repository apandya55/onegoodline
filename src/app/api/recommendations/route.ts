import { z } from "zod";
import { json, route } from "@/lib/api";
import { GuestSignals } from "@/lib/guest";
import { getSlate } from "@/lib/taste";

const Window = z.enum(["5", "10", "20", "any"]).default("10");
const Discovery = z.enum(["focused", "balanced", "wildcard"]).optional();
const Limit = z.coerce.number().int().min(1).max(20).default(10);

const Query = z.object({
  window: Window,
  exclude: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 400) : [])),
  limit: Limit,
  discovery: Discovery,
  readable: z.stringbool().default(false),
});

/** The slate: hero + queue. Guests get the balanced cold-start slate; readers get theirs. */
export const GET = route(async ({ req, user, tz }) => {
  const q = Query.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json(await getSlate({ userId: user?.id ?? null, window: q.window, exclude: q.exclude, limit: q.limit, discovery: q.discovery, readable: q.readable, tz }));
});

const Body = z.object({
  window: Window,
  exclude: z.array(z.number().int().positive()).max(1000).default([]),
  limit: Limit,
  discovery: Discovery,
  readable: z.boolean().default(false),
  guest: GuestSignals.default([]),
});

/**
 * Same slate, for a guest who has reacted to essays: their signals ride along in the body and
 * re-rank the corpus live. Nothing is written; signed-in readers' own history always wins.
 */
export const POST = route(async ({ req, user, tz }) => {
  const b = Body.parse(await req.json());
  return json(await getSlate({ userId: user?.id ?? null, window: b.window, exclude: b.exclude, limit: b.limit, discovery: b.discovery, readable: b.readable, guest: b.guest, tz }));
});
