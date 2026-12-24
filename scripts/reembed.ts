/**
 * Re-embed everything with the current provider (after switching EMBEDDINGS_PROVIDER).
 * Essays and passages come from stored text, so nothing is re-fetched.
 */
import { eq } from "drizzle-orm";
import { closeDb, openDb, getDb, schema } from "@/db";
import { getEmbedder } from "@/lib/embeddings";
import { embedEssay } from "@/lib/ingest/embed-essay";
import { toBuffer } from "@/lib/vector";
import { refuseLive } from "./guard";

async function main() {
  refuseLive("rewrites every essay, passage, highlight and note");
  await openDb();
  const db = getDb();
  const model = getEmbedder().id;
  const essays = await db.select({ id: schema.essays.id, title: schema.essays.title, excerpt: schema.essays.excerpt, text: schema.essays.contentText }).from(schema.essays);
  let n = 0;
  for (const e of essays) {
    const blocks = e.text.split("\n\n");
    const emb = await embedEssay(e.title, e.excerpt, blocks);
    await db.transaction(async (tx) => {
            await tx.update(schema.essays).set({ embedding: toBuffer(emb.vector), embeddingModel: model }).where(eq(schema.essays.id, e.id));
            await tx.delete(schema.essayChunks).where(eq(schema.essayChunks.essayId, e.id));
            if (emb.chunks.length) {
              await tx.insert(schema.essayChunks)
                          .values(emb.chunks.map((c) => ({ essayId: e.id, idx: c.idx, blockStart: c.blockStart, blockEnd: c.blockEnd, text: c.text.slice(0, 2000), embedding: toBuffer(c.vector) })));
            }
          });
    if (++n % 25 === 0) console.log(`  ${n}/${essays.length} essays`);
  }
  for (const h of await db.select().from(schema.highlights)) {
    const [v] = await getEmbedder().embed([h.note ? `${h.quote}\n\n${h.note}` : h.quote]);
    await db.update(schema.highlights).set({ embedding: toBuffer(v), embeddingModel: model }).where(eq(schema.highlights.id, h.id));
  }
  for (const note of await db.select().from(schema.notes)) {
    const [v] = await getEmbedder().embed([note.body]);
    await db.update(schema.notes).set({ embedding: toBuffer(v), embeddingModel: model }).where(eq(schema.notes.id, note.id));
  }
  console.log(`Re-embedded ${essays.length} essays plus all highlights and notes with ${model}`);
  await closeDb();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
