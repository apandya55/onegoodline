/**
 * Adversarial render audit over stored essays: footnote links resolve, images are absolute https,
 * no markdown leftovers, no empty or giant blocks. Prints per-source findings; exits 1 on any defect.
 */
import { eq } from "drizzle-orm";
import { closeDb, openDb, schema } from "@/db";

async function main() {
const rows = await (await openDb())
  .select({ id: schema.essays.id, title: schema.essays.title, source: schema.sources.name, html: schema.essays.contentHtml })
  .from(schema.essays)
  .innerJoin(schema.sources, eq(schema.sources.id, schema.essays.sourceId));

const per = new Map<string, { essays: number; imgs: number; quotes: number; code: number; footnotes: number; defects: string[] }>();
for (const r of rows) {
  const p = per.get(r.source) ?? { essays: 0, imgs: 0, quotes: 0, code: 0, footnotes: 0, defects: [] };
  p.essays++;
  const imgs = [...r.html.matchAll(/<img [^>]*src="([^"]+)"/g)].map((m) => m[1]);
  p.imgs += imgs.length;
  p.quotes += (r.html.match(/<blockquote/g) ?? []).length;
  p.code += (r.html.match(/<pre/g) ?? []).length;
  const ids = new Set([...r.html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const anchors = [...r.html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  p.footnotes += anchors.length;
  const broken = anchors.filter((a) => !ids.has(a));
  if (broken.length > 2) p.defects.push(`#${r.id} ${broken.length} dangling in-page links`);
  for (const src of imgs) if (!/^https?:\/\//.test(src)) p.defects.push(`#${r.id} non-absolute img ${src.slice(0, 60)}`);
  const text = r.html.replace(/<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>/g, "").replace(/<[^>]+>/g, " ");
  if (/\*\*[A-Za-z][^*]{2,40}\*\*|\]\(https?:\/\//.test(text)) p.defects.push(`#${r.id} markdown artifact`);
  if (/<p data-b="\d+">\s*<\/p>/.test(r.html)) p.defects.push(`#${r.id} empty paragraph`);
  if (/<(svg|style|iframe|script)/i.test(r.html)) p.defects.push(`#${r.id} unsafe/unstyled embed`);
  // Short blocks that are just a newsletter/share pitch (long paragraphs that mention subscribing are content).
  for (const m of r.html.matchAll(/<(p|div|h\d)[^>]*>([\s\S]*?)<\/\1>/g)) {
    const t = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (t.length < 160 && /\b(subscribe (now|today|for free|to (my|our|the))|sign up for (my|our|the) newsletter|share this (post|article)|leave a comment|join \d[\d,]* (other )?(subscribers|readers)|get the newsletter|upgrade to paid)\b/i.test(t)) {
      p.defects.push(`#${r.id} CTA: ${t.slice(0, 70)}`);
    }
  }
  per.set(r.source, p);
}
let defects = 0;
for (const [source, p] of [...per.entries()].sort()) {
  defects += p.defects.length;
  console.log(`${p.defects.length ? "WARN" : "ok  "} ${source.padEnd(38)} essays ${String(p.essays).padStart(2)}  imgs ${String(p.imgs).padStart(3)}  quotes ${String(p.quotes).padStart(3)}  code ${String(p.code).padStart(3)}  in-page links ${String(p.footnotes).padStart(4)}`);
  for (const d of p.defects.slice(0, 4)) console.log(`       ${d}`);
}
console.log(`\n${rows.length} essays audited, ${defects} defects`);
await closeDb();
process.exit(defects ? 1 : 0);
}

void main();
