/** Applies the current title rules to essays already stored, keeping anything a reader has touched. */
import { inArray, notInArray, sql } from "drizzle-orm";
import { closeDb, getDb, openDb, schema } from "@/db";
import { isListTitle } from "@/lib/ingest/quality";
import { refuseLive } from "./guard";

async function main() {
  if (process.argv.includes("--yes")) refuseLive("deletes essays");
  await openDb();
  const db = getDb();
  const e = schema.essays;
  const kept = [schema.interactions, schema.highlights, schema.notes].map((t) => sql`select ${t.essayId} from ${t} where ${t.essayId} is not null`);
  const rows = await db.select({ id: e.id, title: e.title, url: e.url, urlKey: e.urlKey, sourceId: e.sourceId }).from(e).where(notInArray(e.id, sql`(${sql.join(kept, sql` union `)})`));
  const drop = rows.filter((r) => isListTitle(r.title));
  for (const r of drop) console.log(`  - ${r.title}`);
  if (drop.length && process.argv.includes("--yes")) {
    await db.transaction(async (tx) => {
      // Remembered as skipped, so the next sync doesn't bring them back.
      await tx.insert(schema.skippedItems).values(drop.map((r) => ({ urlKey: r.urlKey, sourceId: r.sourceId, url: r.url, title: r.title, reason: "link-roundup", checkedAt: Date.now() }))).onConflictDoNothing();
      await tx.delete(e).where(inArray(e.id, drop.map((r) => r.id)));
    });
    console.log(`Removed ${drop.length}.`);
  } else console.log(`${drop.length} would go. Run again with --yes to remove them.`);
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
