import { z } from "zod";
import { json, rateLimit, requireUser, route } from "@/lib/api";
import { briefsAvailable, listBriefs, requestBrief } from "@/lib/briefs";

export const GET = route(async ({ user }) => json({ available: briefsAvailable(), briefs: user ? await listBriefs(user.id) : [] }));

const Body = z.object({ bookKey: z.string().regex(/^\/works\/OL\d+W$/), goal: z.string().trim().max(600).default("") });

export const POST = route(async ({ req, user }) => {
  const me = requireUser(user);
  const body = Body.parse(await req.json());
  rateLimit(`brief:${me.id}`, 20);
  return json({ brief: await requestBrief(me.id, body) }, { status: 202 });
});
