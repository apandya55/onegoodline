import { getEmbedder } from "@/lib/embeddings";
import { countWords } from "./text";
import { normalize, type Vec } from "@/lib/vector";

export interface Chunk {
  idx: number;
  blockStart: number;
  blockEnd: number;
  text: string;
}

const CHUNK_WORDS = 170; // ~230 word-pieces: inside MiniLM's 256-token window
const MAX_CHUNKS = 24;
const TITLE_WEIGHT = 0.35;

/** Group consecutive blocks into ~170-word passages, remembering which blocks each covers. */
export function chunkBlocks(blocks: string[]): Chunk[] {
  const chunks: Chunk[] = [];
  let buf: string[] = [];
  let words = 0;
  let start = 0;
  blocks.forEach((block, i) => {
    if (!block.trim()) return;
    if (buf.length === 0) start = i;
    buf.push(block);
    words += countWords(block);
    if (words >= CHUNK_WORDS) {
      chunks.push({ idx: chunks.length, blockStart: start, blockEnd: i, text: buf.join("\n") });
      buf = [];
      words = 0;
    }
  });
  if (buf.length) {
    const last = chunks[chunks.length - 1];
    // Fold a short tail into the previous chunk instead of embedding a scrap.
    if (last && words < CHUNK_WORDS / 3) {
      last.text += "\n" + buf.join("\n");
      last.blockEnd = blocks.length - 1;
    } else {
      chunks.push({ idx: chunks.length, blockStart: start, blockEnd: blocks.length - 1, text: buf.join("\n") });
    }
  }
  return chunks;
}

/** Evenly sample long essays down to MAX_CHUNKS, always keeping the opening and the close. */
export function sampleChunks(chunks: Chunk[], max = MAX_CHUNKS): Chunk[] {
  if (chunks.length <= max) return chunks;
  const picked: Chunk[] = [];
  for (let k = 0; k < max; k++) picked.push(chunks[Math.round((k * (chunks.length - 1)) / (max - 1))]);
  return picked.map((c, i) => ({ ...c, idx: i }));
}

export interface EssayEmbedding {
  vector: Vec;
  chunks: Array<Chunk & { vector: Vec }>;
  model: string;
}

/**
 * Essay vector = normalize(0.35 · title-and-excerpt + 0.65 · mean(passages)).
 * Passages are sampled across the whole essay, so a long piece is represented
 * by its argument, not just its introduction.
 */
export async function embedEssay(title: string, excerpt: string, blocks: string[]): Promise<EssayEmbedding> {
  const embedder = getEmbedder();
  const chunks = sampleChunks(chunkBlocks(blocks));
  const head = `${title}. ${excerpt}`;
  const vectors = await embedder.embed([head, ...chunks.map((c) => c.text)]);
  const [headVec, ...chunkVecs] = vectors;
  const acc = new Float32Array(headVec.length);
  for (let i = 0; i < acc.length; i++) acc[i] = TITLE_WEIGHT * headVec[i];
  if (chunkVecs.length) {
    const w = (1 - TITLE_WEIGHT) / chunkVecs.length;
    for (const v of chunkVecs) for (let i = 0; i < acc.length; i++) acc[i] += w * v[i];
  }
  return {
    vector: normalize(acc),
    chunks: chunks.map((c, i) => ({ ...c, vector: chunkVecs[i] })),
    model: embedder.id,
  };
}
