import { sql } from "drizzle-orm";
import { closeDb, openDb } from "@/db";
import { config } from "@/lib/config";

async function main() {
  const db = await openDb(); // applies pending migrations
  const tables = await db.execute(sql`select tablename from pg_tables where schemaname = 'public' order by 1`);
  const rows = (Array.isArray(tables) ? tables : (tables as unknown as { rows: unknown[] }).rows) as Array<{ tablename: string }>;
  console.log(`Database ready: ${config.databaseUrl ? new URL(config.databaseUrl).host : config.localDbDir}`);
  console.log(`Tables: ${rows.map((t) => t.tablename).join(", ")}`);
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
