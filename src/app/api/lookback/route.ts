import { z } from "zod";
import { json, requireUser, route } from "@/lib/api";
import { answerLookback, nextLookback } from "@/lib/lookback";

export const GET = route(async ({ user }) => json({ item: user ? await nextLookback(user.id) : null }));

const Body = z.object({ kind: z.enum(["highlight", "note"]), id: z.number().int().positive(), answer: z.enum(["had", "lost", "drop"]) });

export const POST = route(async ({ req, user }) => {
  const me = requireUser(user);
  const { kind, id, answer } = Body.parse(await req.json());
  await answerLookback(me.id, kind, id, answer);
  return json({ item: await nextLookback(me.id) });
});
