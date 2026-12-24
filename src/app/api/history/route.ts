import { z } from "zod";
import { json, route } from "@/lib/api";
import { GuestSignals } from "@/lib/guest";
import { history } from "@/lib/history";

export const GET = route(async ({ user }) => json(await history({ userId: user?.id ?? null })));

const Body = z.object({ guest: GuestSignals.default([]) });

/** A guest's own history, computed from what their browser sends. Nothing is stored. */
export const POST = route(async ({ req, user }) => json(await history({ userId: user?.id ?? null, guest: Body.parse(await req.json()).guest })));
