/** Finds the eight directions the library varies along most, for lib/cover-shape.ts. Running it again redraws every cover. */
import fs from "node:fs";
import { closeDb, openDb } from "@/db";
import { getCorpus } from "@/lib/corpus";

const AXES = 8;
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

async function main() {
  await openDb();
  const { vectors } = await getCorpus();
  await closeDb();
  const dims = vectors[0].length;
  const mean = new Float64Array(dims);
  for (const v of vectors) for (let i = 0; i < dims; i++) mean[i] += v[i] / vectors.length;
  const centred = vectors.map((v) => Float64Array.from(v, (x, i) => x - mean[i]));

  const axes: Float64Array[] = [];
  const spread: number[] = [];
  for (let k = 0; k < AXES; k++) {
    let v = Float64Array.from({ length: dims }, (_, i) => Math.sin(i * 12.9898 + k * 78.233));
    for (let step = 0; step < 40; step++) {
      const next = new Float64Array(dims);
      for (const c of centred) {
        const d = dot(c, v);
        for (let i = 0; i < dims; i++) next[i] += d * c[i];
      }
      for (const p of axes) {
        const d = dot(next, p);
        for (let i = 0; i < dims; i++) next[i] -= d * p[i];
      }
      const len = Math.sqrt(dot(next, next));
      v = next.map((x) => x / len);
    }
    axes.push(v);
    spread.push(Math.sqrt(centred.reduce((s, c) => s + dot(c, v) ** 2, 0) / centred.length));
  }
  const round = (x: number) => Math.round(x * 1e4) / 1e4;
  fs.writeFileSync("src/assets/cover-basis.json", JSON.stringify({ mean: Array.from(mean, round), axes: axes.map((a, k) => Array.from(a, (x) => round(x / (spread[k] * 1.1)))) }));
  console.log(`cover basis from ${vectors.length} essays`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
