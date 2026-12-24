import { intParam, json, requireUser, route } from "@/lib/api";
import { deleteBrief, getBrief } from "@/lib/briefs";

export const GET = route<{ id: string }>(async ({ params, user }) => json({ brief: await getBrief(requireUser(user).id, intParam(params.id)) }));

export const DELETE = route<{ id: string }>(async ({ params, user }) => {
  await deleteBrief(requireUser(user).id, intParam(params.id));
  return json({ ok: true });
});
