/**
 * Deterministic vector math over Float32Array. No randomness anywhere:
 * the same inputs always produce the same rankings.
 */
export type Vec = Float32Array;

export function dot(a: Vec, b: Vec): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export function norm(a: Vec): number {
  return Math.sqrt(dot(a, a));
}

/** Returns a unit-length copy. A zero vector stays zero. */
export function normalize(a: Vec): Vec {
  const n = norm(a);
  const out = new Float32Array(a.length);
  if (n === 0) return out;
  for (let i = 0; i < a.length; i++) out[i] = a[i] / n;
  return out;
}

/** Cosine similarity. Safe for non-normalised input. */
export function cosine(a: Vec, b: Vec): number {
  const na = norm(a);
  const nb = norm(b);
  if (na === 0 || nb === 0) return 0;
  return dot(a, b) / (na * nb);
}

/** Weighted mean of vectors, normalised. Returns null when total weight is ~0. */
export function weightedCentroid(vectors: Vec[], weights: number[]): Vec | null {
  if (vectors.length === 0) return null;
  const dims = vectors[0].length;
  const acc = new Float32Array(dims);
  let total = 0;
  for (let k = 0; k < vectors.length; k++) {
    const w = weights[k];
    if (!(w > 0)) continue;
    total += w;
    const v = vectors[k];
    for (let i = 0; i < dims; i++) acc[i] += w * v[i];
  }
  if (total < 1e-9) return null;
  return normalize(acc);
}

export function mean(vectors: Vec[]): Vec {
  const dims = vectors[0]?.length ?? 0;
  const acc = new Float32Array(dims);
  for (const v of vectors) for (let i = 0; i < dims; i++) acc[i] += v[i];
  if (vectors.length) for (let i = 0; i < dims; i++) acc[i] /= vectors.length;
  return acc;
}

export function toBuffer(v: Vec): Buffer {
  return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
}

/** Copies, so the result is always 4-byte aligned regardless of the Buffer's pool offset. */
export function fromBuffer(buf: Buffer | Uint8Array): Vec {
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

export function isValidEmbedding(v: Vec | null | undefined, dims: number): boolean {
  if (!v || v.length !== dims) return false;
  let sq = 0;
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i])) return false;
    sq += v[i] * v[i];
  }
  return sq > 0.5; // stored vectors are unit length
}
