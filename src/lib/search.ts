import { getCorpus } from "@/lib/corpus";
import { DOMAIN_KEYS, domainLabel, type DomainKey } from "@/lib/domains";
import { embedOne } from "@/lib/embeddings";
import { inWindow, type TimeWindow } from "@/lib/recommender";
import { dot, type Vec } from "@/lib/vector";

export interface SearchHit {
  id: number;
  title: string;
  author: string | null;
  sourceName: string;
  domain: string;
  domainLabel: string;
  readMinutes: number;
  excerpt: string;
  publishedAt: number | null;
  match: "lexical" | "semantic" | "both" | "browse";
}

export interface SearchResult {
  query: string;
  domain: DomainKey | null;
  window: TimeWindow;
  total: number;
  corpusTotal: number;
  items: SearchHit[];
  domains: Array<{ key: DomainKey; label: string; count: number }>;
}

const SEMANTIC_FLOOR = 0.28;

function tokenize(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

function lexicalScore(
  essay: { title: string; author: string | null; sourceName: string; excerpt: string },
  needle: string,
  terms: string[],
): number {
  const title = essay.title.toLowerCase();
  const by = `${essay.author ?? ""} ${essay.sourceName}`.toLowerCase();
  const excerpt = essay.excerpt.toLowerCase();

  let score = 0;
  if (title.includes(needle)) score = Math.max(score, 0.96);
  if (by.includes(needle)) score = Math.max(score, 0.86);
  if (excerpt.includes(needle)) score = Math.max(score, 0.62);

  if (terms.length > 0) {
    let titleHits = 0;
    let byHits = 0;
    let anyHits = 0;
    for (const t of terms) {
      const inTitle = title.includes(t);
      const inBy = by.includes(t);
      const inExcerpt = excerpt.includes(t);
      if (inTitle) titleHits++;
      if (inBy) byHits++;
      if (inTitle || inBy || inExcerpt) anyHits++;
    }
    const fracTitle = titleHits / terms.length;
    const fracBy = byHits / terms.length;
    const fracAny = anyHits / terms.length;
    if (fracTitle === 1) score = Math.max(score, 0.88);
    else if (fracBy === 1) score = Math.max(score, 0.8);
    else if (fracAny === 1) score = Math.max(score, 0.56 + fracTitle * 0.25);
    else if (fracTitle > 0 || fracBy > 0) score = Math.max(score, 0.34 * Math.max(fracTitle, fracBy));
    else if (fracAny >= 0.5 && terms.length >= 2) score = Math.max(score, 0.26 * fracAny);
  }
  return score;
}

/**
 * Hybrid lexical + semantic search over the in-memory corpus.
 * Empty query browses the chosen domain/length window ordered by recency and depth.
 */
export async function searchCorpus(opts: {
  q?: string;
  domain?: DomainKey | null;
  window?: TimeWindow;
  limit?: number;
}): Promise<SearchResult> {
  const corpus = await getCorpus();
  const query = (opts.q ?? "").trim();
  const domain = opts.domain ?? null;
  const win: TimeWindow = opts.window ?? "any";
  const limit = Math.max(1, Math.min(50, opts.limit ?? 20));

  const domainCounts = new Map<string, number>();
  for (const e of corpus.essays) domainCounts.set(e.domain, (domainCounts.get(e.domain) ?? 0) + 1);
  const domains = DOMAIN_KEYS.map((key) => ({ key, label: domainLabel(key), count: domainCounts.get(key) ?? 0 })).filter((d) => d.count > 0);

  const pool: number[] = [];
  for (let i = 0; i < corpus.essays.length; i++) {
    const e = corpus.essays[i];
    if (domain && e.domain !== domain) continue;
    if (!inWindow(e.readMinutes, win)) continue;
    pool.push(i);
  }

  if (!query) {
    const sorted = pool
      .slice()
      .sort((a, b) => {
        const ea = corpus.essays[a];
        const eb = corpus.essays[b];
        const pa = ea.publishedAt ?? 0;
        const pb = eb.publishedAt ?? 0;
        if (pb !== pa) return pb - pa;
        return eb.wordCount - ea.wordCount;
      });
    return {
      query,
      domain,
      window: win,
      total: sorted.length,
      corpusTotal: corpus.essays.length,
      items: sorted.slice(0, limit).map((i) => {
        const e = corpus.essays[i];
        return {
          id: e.id,
          title: e.title,
          author: e.author,
          sourceName: e.sourceName,
          domain: e.domain,
          domainLabel: domainLabel(e.domain),
          readMinutes: e.readMinutes,
          excerpt: e.excerpt,
          publishedAt: e.publishedAt,
          match: "browse",
        };
      }),
      domains,
    };
  }

  const needle = query.toLowerCase();
  const terms = tokenize(query);
  let qv: Vec | null = null;
  if (query.length >= 3) {
    try {
      qv = await embedOne(query);
    } catch {
      qv = null;
    }
  }

  const scored: Array<{ i: number; score: number; match: SearchHit["match"] }> = [];
  for (const i of pool) {
    const e = corpus.essays[i];
    const lex = lexicalScore(e, needle, terms);
    const sem = qv ? dot(corpus.vectors[i], qv) : 0;
    const hasLex = lex >= 0.25;
    const hasSem = sem >= SEMANTIC_FLOOR;
    if (!hasLex && !hasSem) continue;
    const score = Math.max(lex, sem) + 0.35 * Math.min(lex, Math.max(0, sem));
    const match: SearchHit["match"] = hasLex && hasSem ? "both" : hasLex ? "lexical" : "semantic";
    scored.push({ i, score, match });
  }

  scored.sort((a, b) => b.score - a.score || corpus.essays[b.i].wordCount - corpus.essays[a.i].wordCount);

  return {
    query,
    domain,
    window: win,
    total: scored.length,
    corpusTotal: corpus.essays.length,
    items: scored.slice(0, limit).map(({ i, match }) => {
      const e = corpus.essays[i];
      return {
        id: e.id,
        title: e.title,
        author: e.author,
        sourceName: e.sourceName,
        domain: e.domain,
        domainLabel: domainLabel(e.domain),
        readMinutes: e.readMinutes,
        excerpt: e.excerpt,
        publishedAt: e.publishedAt,
        match,
      };
    }),
    domains,
  };
}
