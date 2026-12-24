/** Print the immutable account ID to use for OWNER_USER_ID. Never changes privileges or data. */
import { asc, eq } from "drizzle-orm";
import { closeDb, one, openDb, schema } from "@/db";

async function main() {
  const db = await openDb();
  const handle = process.argv[2]?.replace(/^@/, "").toLowerCase();
  const user = await one(db.select({ id: schema.user.id }).from(schema.user).where(handle ? eq(schema.user.handle, handle) : undefined).orderBy(asc(schema.user.createdAt)).limit(1));
  if (!user) throw new Error("No matching account. Create your account locally before deploying, then run this command again.");
  console.log(`OWNER_USER_ID=${user.id}`);
  await closeDb();
}
main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await closeDb();
  process.exitCode = 1;
});
