import { z } from "zod";
import { json, requireUser, route } from "@/lib/api";
import { GuestSignals, mergeGuestHistory } from "@/lib/guest";

const Body = z.object({ signals: GuestSignals });

/** Called right after sign-up or sign-in with whatever the visitor did as a guest. */
export const POST = route(async ({ req, user }) => {
  const me = requireUser(user);
  return json(await mergeGuestHistory(me.id, Body.parse(await req.json()).signals));
});
