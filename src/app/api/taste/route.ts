import { z } from "zod";
import { json, route } from "@/lib/api";
import { GuestSignals } from "@/lib/guest";
import { observatory } from "@/lib/observatory";

export const GET = route(async ({ user }) => json(await observatory({ userId: user?.id ?? null })));

const Body = z.object({ guest: GuestSignals.default([]) });

/** The same view for a guest, computed from the history their browser sends. Nothing is stored. */
export const POST = route(async ({ req, user }) => json(await observatory({ userId: user?.id ?? null, guest: Body.parse(await req.json()).guest })));
