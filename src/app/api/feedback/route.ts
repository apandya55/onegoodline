import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { forbidden, json, rateLimit, requireUser, route } from "@/lib/api";
import { isOwner } from "@/lib/owner";

const Body = z.object({ body: z.string().trim().min(3).max(2000) });

/** Anyone can write to whoever runs the site, with or without an account. */
export const POST = route(async ({ req, user, who }) => {
  rateLimit(`feedback:${who}`, 5);
  rateLimit("feedback", 60);
  const { body } = Body.parse(await req.json());
  await getDb().insert(schema.feedback).values({ userId: user?.id ?? null, body, createdAt: Date.now() });
  return json({ sent: true }, { status: 201 });
});

export const GET = route(async ({ user }) => {
  const me = requireUser(user);
  if (!(await isOwner(me.id))) throw forbidden();
  const rows = await getDb()
    .select({ id: schema.feedback.id, body: schema.feedback.body, createdAt: schema.feedback.createdAt, handle: schema.user.handle })
    .from(schema.feedback)
    .leftJoin(schema.user, eq(schema.user.id, schema.feedback.userId))
    .orderBy(desc(schema.feedback.id))
    .limit(100);
  return json({ feedback: rows });
});
