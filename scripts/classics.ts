/** Adds the public-domain essays in content/classics.json. Safe to repeat. */
import { closeDb, openDb } from "@/db";
import { addClassics } from "@/lib/ingest/classics";

async function main() {
  await openDb();
  console.log(`Added ${await addClassics()} classic essays`);
  await closeDb();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
