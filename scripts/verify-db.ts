/**
 * Gate 1 verification: corpus health, quality floor, embeddings and HTML hygiene,
 * measured directly in the database. Exits 1 if any check fails.
 */
import { closeDb, openDb, schema } from "@/db";
import { config } from "@/lib/config";
import { DOMAIN_KEYS } from "@/lib/domains";
import { fromBuffer, isValidEmbedding } from "@/lib/vector";

interface Check {
  name: string;
  pass: boolean;
  detail: string;
}

async function main() {
  const db = await openDb();
  const checks: Check[] = [];
  const check = (name: string, n: number, min = 0) => checks.push({ name, pass: min ? n >= min : n === 0, detail: String(n) });
  const [sources, essays, chunks] = await Promise.all([
    db.select().from(schema.sources),
    db.select().from(schema.essays),
    db.selectDistinct({ id: schema.essayChunks.essayId }).from(schema.essayChunks),
  ]);
  const perSource = new Map<number, number>();
  for (const e of essays) perSource.set(e.sourceId, (perSource.get(e.sourceId) ?? 0) + 1);
  const healthy = sources.filter((s) => s.status === "active" && perSource.has(s.id)).map((s) => ({ name: s.name, domain: s.domain, n: perSource.get(s.id)! }));
  const count = (test: (e: (typeof essays)[number]) => boolean) => essays.filter(test).length;
  const chunked = new Set(chunks.map((c) => c.id));

  check("active healthy sources ≥ 20", healthy.length, 20);
  check("domains represented ≥ 6", new Set(essays.map((e) => e.domain).filter((d) => (DOMAIN_KEYS as string[]).includes(d))).size, 6);
  check("full-text essays ≥ 100", essays.length, 100);
  check("essays under 350 words = 0", count((e) => e.wordCount < config.ingest.minWords));
  check("essays with near-empty stored text = 0", count((e) => e.contentText.length < 1500));
  check(`malformed embeddings (≠${config.embeddings.dims}-d unit) = 0`, count((e) => !isValidEmbedding(fromBuffer(e.embedding), config.embeddings.dims)));
  check("essays without passage embeddings = 0", count((e) => !chunked.has(e.id)));
  check("unescaped <script> tags = 0", count((e) => /<script\b/i.test(e.contentHtml)));
  check("inline on*= handlers = 0", count((e) => /<[a-z][^>]*\son[a-z]+\s*=/i.test(e.contentHtml)));
  check("javascript:/data: URLs = 0", count((e) => /(href|src)\s*=\s*["']?\s*(javascript|data|vbscript):/i.test(e.contentHtml)));
  check("style/iframe/form/svg remnants = 0", count((e) => /<(style|iframe|object|embed|form|svg)\b|<[a-z][^>]*\sstyle\s*=/i.test(e.contentHtml)));
  check("relative image URLs = 0", count((e) => /<img[^>]*src="\.?\//.test(e.contentHtml)));

  const width = Math.max(...checks.map((c) => c.name.length));
  for (const c of checks) console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name.padEnd(width)}  ${c.detail}`);
  console.log("\nHealthy sources:");
  for (const s of healthy) console.log(`  ${s.name.padEnd(38)} ${s.domain.padEnd(11)} ${s.n}`);
  const failed = checks.filter((c) => !c.pass);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  await closeDb();
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
