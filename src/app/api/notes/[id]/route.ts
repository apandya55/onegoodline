import { z } from "zod";
import { intParam, json, rateLimit, requireUser, route } from "@/lib/api";
import { deleteNote, updateNote } from "@/lib/ideas";

const Patch = z.object({ body: z.string().trim().min(1).max(4000).optional(), isPublic: z.boolean().optional() });

export const PATCH = route<{ id: string }>(async ({ req, params, user }) => {
  const me = requireUser(user);
  rateLimit(`write:${me.id}`, 300);
  return json({ note: await updateNote(me, intParam(params.id), Patch.parse(await req.json())) });
});

export const DELETE = route<{ id: string }>(async ({ params, user, tz }) => {
  await deleteNote(requireUser(user), intParam(params.id), tz);
  return json({ ok: true });
});
