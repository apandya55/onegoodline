/**
 * Live-tests every seed source: fetches the feed (or sitemap), then pulls the
 * first two entries through the real extraction + sanitising + quality gate,
 * without writing anything. Run before seeding; prune anything that fails.
 */
import fs from "node:fs";
import { readSource } from "@/lib/ingest/feeds";
import { extractFromPage } from "@/lib/ingest/extract";
import { fetchText } from "@/lib/ingest/fetch";
import { assessQuality, looksTruncated } from "@/lib/ingest/quality";
import { finalizeArticleHtml } from "@/lib/ingest/sanitize";
import { SEED_SOURCES, type SeedSource } from "@/lib/ingest/seed-sources";
import { cleanTitle, countWords } from "@/lib/ingest/text";

interface Row {
  name: string;
  domain: string;
  ok: boolean;
  entries: number;
  sample: string;
  ms: number;
}

async function check(s: SeedSource): Promise<Row> {
  const t0 = Date.now();
  try {
    const feed = await readSource({ kind: s.kind, feedUrl: s.feedUrl, config: s.config ?? null, isSeed: true });
    if (feed.entries.length === 0) return { name: s.name, domain: s.domain, ok: false, entries: 0, sample: "no entries", ms: Date.now() - t0 };
    const verdicts: string[] = [];
    let passed = 0;
    for (const entry of feed.entries.slice(0, 4)) {
      if (passed >= 2) break;
      let html = entry.contentHtml;
      let text = "";
      let title = entry.title ? cleanTitle(entry.title, [s.name]) : "";
      let pageText: string | undefined;
      if (html) {
        const c = finalizeArticleHtml(html, entry.link, title);
        text = c.text;
        html = c.html;
      }
      if (!html || countWords(text) < Math.max(350, s.config?.minWords ?? 0) || looksTruncated(text)) {
        const page = await fetchText(entry.link);
        const ex = page.ok ? extractFromPage(page.text, page.url) : null;
        if (!ex) {
          verdicts.push(`fetch ${page.status}`);
          continue;
        }
        title ||= cleanTitle(ex.title ?? "", [s.name, ex.siteName]);
        const c = finalizeArticleHtml(ex.contentHtml, page.url, title);
        html = c.html;
        text = c.text;
        pageText = ex.pageText;
      }
      const words = countWords(text);
      const v = assessQuality({ title, text, html, wordCount: words, minWords: s.config?.minWords, hasAudio: entry.hasAudio, pageText });
      if (v.ok) passed++;
      verdicts.push(v.ok ? `✓${words}w` : `✗${v.reason}`);
    }
    return { name: s.name, domain: s.domain, ok: passed > 0, entries: feed.entries.length, sample: verdicts.join(" "), ms: Date.now() - t0 };
  } catch (err) {
    return { name: s.name, domain: s.domain, ok: false, entries: 0, sample: err instanceof Error ? err.message.slice(0, 80) : String(err), ms: Date.now() - t0 };
  }
}

/** `--candidates file.json` ([[domain, name, feed, minWords], …]) tests sources before they are added. */
function list(): SeedSource[] {
  const i = process.argv.indexOf("--candidates");
  if (i < 0) return SEED_SOURCES;
  const rows = JSON.parse(fs.readFileSync(process.argv[i + 1], "utf8")) as Array<[string, string, string, number]>;
  return rows.map(([domain, name, feedUrl, minWords]) => ({ domain, name, feedUrl, siteUrl: new URL(feedUrl).origin, kind: "rss", config: { minWords } }));
}

async function main() {
  const sources = list();
  const rows: Row[] = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: 10 }, async () => {
      while (cursor < sources.length) rows.push(await check(sources[cursor++]));
    }),
  );
  rows.sort((a, b) => sources.findIndex((s) => s.name === a.name) - sources.findIndex((s) => s.name === b.name));
  for (const r of rows) {
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name.padEnd(38)} ${r.domain.padEnd(11)} ${String(r.entries).padStart(4)} entries  ${String(r.ms).padStart(5)}ms  ${r.sample}`);
  }
  const passing = rows.filter((r) => r.ok);
  const domains = new Set(passing.map((r) => r.domain).filter((d) => d !== "auto"));
  console.log(`\n${passing.length}/${rows.length} sources healthy across ${domains.size} fixed domains`);
  process.exit(passing.length >= 20 ? 0 : 1);
}

void main();
