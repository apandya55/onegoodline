import { z } from "zod";
import { findTextCollisions } from "@/lib/collisions";
import { json, rateLimit, requireUser, route } from "@/lib/api";

const Body = z.object({ text: z.string().trim().min(3).max(2000), essayId: z.number().int().positive().nullable().default(null) });

/** Live collisions for a note while it is being written. */
export const POST = route(async ({ req, user }) => {
  const me = requireUser(user);
  rateLimit(`live:${me.id}`, 1200);
  const body = Body.parse(await req.json());
  return json({ collisions: await findTextCollisions(me.id, body.text, body.essayId) });
});
