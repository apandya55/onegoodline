import { isPublicSite } from "@/lib/site-mode";
import { asc } from "drizzle-orm";
import { getDb, schema, one } from "@/db";

/** Public sites never grant privileges based on signup order, even after account deletion. */
export async function isOwner(userId: string): Promise<boolean> {
  if (isPublicSite()) return !!userId && userId === process.env.OWNER_USER_ID?.trim();
  const first = await one(getDb().select({ id: schema.user.id }).from(schema.user).orderBy(asc(schema.user.createdAt)).limit(1));
  return first?.id === userId;
}
