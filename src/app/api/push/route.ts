import { z } from "zod";
import { json, rateLimit, requireUser, route } from "@/lib/api";
import { config } from "@/lib/config";
import { markSeen } from "@/lib/day";
import { pushAvailable, subscribe, unsubscribe } from "@/lib/push";

/** The key a browser needs to subscribe, or null when this site has no notifications. */
export const GET = route(() => json({ publicKey: pushAvailable() ? config.push.publicKey : null }));

const Endpoint = z.string().url().max(1000);
const Body = z.object({ endpoint: Endpoint, keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }) });

export const POST = route(async ({ req, user, tz }) => {
  const me = requireUser(user);
  rateLimit(`push:${me.id}`, 30);
  const { endpoint, keys } = Body.parse(await req.json());
  await subscribe(me.id, { endpoint, ...keys });
  await markSeen(me.id, tz);
  return json({ ok: true }, { status: 201 });
});

export const DELETE = route(async ({ req, user }) => {
  const me = requireUser(user);
  await unsubscribe(me.id, z.object({ endpoint: Endpoint }).parse(await req.json()).endpoint);
  return json({ ok: true });
});
