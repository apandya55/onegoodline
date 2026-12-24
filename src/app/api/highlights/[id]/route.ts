import { z } from "zod";
import { intParam, json, rateLimit, requireUser, route } from "@/lib/api";
import { deleteHighlight, updateHighlightNote } from "@/lib/ideas";

const Patch = z.object({ note: z.string().trim().max(4000).nullable() });

export const PATCH = route<{ id: string }>(async ({ req, params, user }) => {
  const me = requireUser(user);
  rateLimit(`write:${me.id}`, 300);
  return json({ highlight: await updateHighlightNote(me, intParam(params.id), Patch.parse(await req.json()).note) });
});

export const DELETE = route<{ id: string }>(async ({ params, user, tz }) => {
  await deleteHighlight(requireUser(user), intParam(params.id), tz);
  return json({ ok: true });
});
