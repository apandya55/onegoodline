import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { isDomainKey, type DomainKey } from "@/lib/domains";
import { dot, fromBuffer, type Vec } from "@/lib/vector";

const K = 9;

/** The labelled essays are several megabytes to download, too much to fetch again for every essay of a sync. */
const FRESH_MS = 30 * 60_000;
let cached: { at: number; rows: Array<{ domain: string; vector: Vec }> } | undefined;

async function labelledEssays() {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.rows;
  const rows = (await getDb()
      .select({ domain: schema.essays.domain, embedding: sql<string>`encode(${schema.essays.embedding}, 'base64')` })
      .from(schema.essays)
      .where(eq(schema.essays.domainMethod, "source")))
    .map((row) => ({ domain: row.domain, vector: fromBuffer(Buffer.from(row.embedding, "base64")) }));
  // With too few to vote there is nothing worth keeping, and the next essay should look again.
  if (rows.length >= K * 2) cached = { at: Date.now(), rows };
  return rows;
}

/**
 * Assign a domain to an essay from an eclectic source (Gwern, Aeon-style
 * magazines, user-added URLs) by similarity-weighted k-nearest-neighbour vote
 * over essays whose domain is known from a single-topic source.
 */
export async function classifyDomain(vector: Vec, fallback: string): Promise<{ domain: string; method: "knn" | "source"; confidence: number }> {
  const labelled = await labelledEssays();
  if (labelled.length < K * 2) return { domain: isDomainKey(fallback) ? fallback : "thinking", method: "source", confidence: 0 };

  const scored = labelled
    .map((row) => ({ domain: row.domain, sim: dot(vector, row.vector) }))
    .sort((a, b) => b.sim - a.sim)
    .slice(0, K);
  const votes = new Map<string, number>();
  for (const s of scored) votes.set(s.domain, (votes.get(s.domain) ?? 0) + Math.max(0, s.sim));
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((acc, [, v]) => acc + v, 0) || 1;
  const [best, bestVotes] = ranked[0];
  const confidence = bestVotes / total;
  if (confidence < 0.34 && isDomainKey(fallback)) return { domain: fallback as DomainKey, method: "knn", confidence };
  return { domain: best, method: "knn", confidence };
}
