import { eq, ne, sql } from "drizzle-orm";
import { getDb, one, schema } from "@/db";
import { coverShape } from "@/lib/cover-shape";
import { getEmbedder } from "@/lib/embeddings";
import { licenseOf, saysShared } from "@/lib/license";
import { fromBuffer, type Vec } from "@/lib/vector";

export interface CorpusEssay {
  id: number;
  sourceId: number;
  sourceName: string;
  title: string;
  author: string | null;
  domain: string;
  readMinutes: number;
  wordCount: number;
  excerpt: string;
  url: string;
  publishedAt: number | null;
  /** First picture in the essay, for the feed. */
  image: string | null;
  /** Its license lets anyone republish it. */
  open: boolean;
  /** The eight numbers its cover line is drawn from. */
  shape: number[];
}

export interface Corpus {
  essays: CorpusEssay[];
  /** Unit vectors as stored, parallel to essays. */
  vectors: Vec[];
  index: Map<number, number>;
  version: string;
}

const g = globalThis as unknown as { __corpus?: Corpus; __corpusDirty?: boolean; __corpusCheckedAt?: number; __corpusLoading?: Promise<Corpus> };

/** How long a loaded corpus is trusted before asking the database whether something else changed it. */
const RECHECK_MS = 15_000;

/** Cheap fingerprint: catches inserts from a sync that ran in another process. */
async function fingerprint(): Promise<string> {
  const row = await one(getDb()
      .select({
        n: sql<number>`count(*)::int`,
        maxId: sql<number>`coalesce(max(${schema.essays.id}), 0)`,
        sources: sql<string>`(select string_agg(id::text, ',' order by id) from sources where status = 'pruned')`,
      })
      .from(schema.essays));
  return `${row?.n}:${row?.maxId}:${row?.sources ?? ""}:${getEmbedder().id}`;
}

export function invalidateCorpus(): void {
  g.__corpusDirty = true;
}

/** All essays with vectors, kept in memory. Ranking never waits on the database unless the library changed. */
export async function getCorpus(): Promise<Corpus> {
  const current = g.__corpus;
  if (current && !g.__corpusDirty) {
    if (Date.now() - (g.__corpusCheckedAt ?? 0) < RECHECK_MS) return current;
    g.__corpusCheckedAt = Date.now();
    if ((await fingerprint()) === current.version) return current;
  }
  g.__corpusLoading ??= load().finally(() => (g.__corpusLoading = undefined));
  return g.__corpusLoading;
}

async function load(): Promise<Corpus> {
  g.__corpusDirty = false; // before reading, so an insert that lands mid-load triggers another
  const version = await fingerprint();
  const rows = (await getDb()
      .select({
        id: schema.essays.id,
        sourceId: schema.essays.sourceId,
        sourceName: schema.sources.name,
        feedUrl: schema.sources.feedUrl,
        title: schema.essays.title,
        author: schema.essays.author,
        domain: schema.essays.domain,
        readMinutes: schema.essays.readMinutes,
        wordCount: schema.essays.wordCount,
        excerpt: schema.essays.excerpt,
        url: schema.essays.url,
        publishedAt: schema.essays.publishedAt,
        image: sql<string | null>`substring(${schema.essays.contentHtml} from '<img[^>]* src="(https://[^"]+)"')`,
        saysShared,
        // Base64 is a third shorter than the hex Postgres otherwise sends, and the vectors are most of what a wake-up downloads.
        embedding: sql<string | null>`encode(${schema.essays.embedding}, 'base64')`,
      })
      .from(schema.essays)
      .innerJoin(schema.sources, eq(schema.sources.id, schema.essays.sourceId))
      .where(ne(schema.sources.status, "pruned")))
    .filter((r) => r.embedding);

  const vectors = rows.map((r) => fromBuffer(Buffer.from(r.embedding!, "base64")));
  const corpus: Corpus = {
    essays: rows.map(({ embedding: _e, feedUrl, saysShared, ...rest }, i) => ({ ...rest, open: !!licenseOf({ ...rest, feedUrl, saysShared }), shape: coverShape(vectors[i]) })),
    vectors,
    index: new Map(rows.map((r, i) => [r.id, i])),
    version,
  };
  g.__corpus = corpus;
  g.__corpusCheckedAt = Date.now();
  return corpus;
}
