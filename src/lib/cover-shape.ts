import basis from "@/assets/cover-basis.json";
import type { Vec } from "@/lib/vector";

/**
 * An essay's embedding, reduced to the eight numbers its cover line is drawn from. The directions were taken
 * once from the library (`npm run covers`) and are kept in the repo, so a cover never changes as essays are added.
 */
export function coverShape(vec: Vec): number[] {
  return basis.axes.map((axis) => {
    let d = 0;
    for (let i = 0; i < axis.length; i++) d += ((vec[i] ?? 0) - basis.mean[i]) * axis[i];
    return Math.round(Math.tanh(d) * 1000) / 1000;
  });
}
