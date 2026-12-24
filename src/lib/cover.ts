/**
 * Every essay has a cover: a page of fine ruled lines on its field's colour, one of them bright. The curve comes
 * from the essay's own embedding (lib/cover-shape.ts), so essays about similar things bend alike, and a longer
 * essay is ruled more closely. Every line enters and leaves level, so one day's cover runs on into the next.
 */
export interface Inks {
  ground: string;
  /** The ruled lines. */
  rule: string;
  /** The one good line. */
  line: string;
  /** Type set on the ground: 7:1 or better on each. */
  on: string;
  /** The field's colour where it has to show up small, on any page. */
  dot: string;
}
export const COVER_INKS: Record<string, Inks> = {
  technology: { ground: "#2338bd", rule: "#6177e8", line: "#ffb38c", on: "#ffffff", dot: "#4a60e0" },
  business: { ground: "#dbe6da", rule: "#93b39d", line: "#cf3f1c", on: "#12382b", dot: "#5f9476" },
  economics: { ground: "#7a1734", rule: "#b04d69", line: "#ffd3a6", on: "#ffffff", dot: "#b03a5c" },
  science: { ground: "#d3e5ed", rule: "#7daabd", line: "#dd4a1e", on: "#0c3344", dot: "#4d93b0" },
  progress: { ground: "#f28a52", rule: "#ffbd96", line: "#3a1002", on: "#2a0c02", dot: "#e2662a" },
  history: { ground: "#ecd8ac", rule: "#c6a35f", line: "#8d1f18", on: "#3a2408", dot: "#b98d3d" },
  culture: { ground: "#482170", rule: "#8859b4", line: "#ffc4de", on: "#ffffff", dot: "#8a55bd" },
  psychology: { ground: "#f3c6c9", rule: "#d98891", line: "#821230", on: "#480b1b", dot: "#d26b78" },
  philosophy: { ground: "#1c202c", rule: "#515a74", line: "#f4ebcb", on: "#ffffff", dot: "#6b7693" },
  thinking: { ground: "#1d4b39", rule: "#558a70", line: "#e8f27c", on: "#ffffff", dot: "#3f8a68" },
};
export const inksOf = (domain: string): Inks => COVER_INKS[domain] ?? COVER_INKS.philosophy;
/** For anything with class "cover", "book" or "stage": the ground and the type on it. */
export const coverStyle = (domain: string) => ({ ["--cover" as string]: inksOf(domain).ground, ["--on" as string]: inksOf(domain).on });

/** What a cover is drawn from. */
export interface CoverSeed {
  domain: string;
  readMinutes: number;
  shape: number[];
}

type Point = [number, number];
/** A cubic segment: two control points and where it ends. */
export type Segment = [Point, Point, Point];

export interface Frame {
  width: number;
  height: number;
}

const TURNS = 3;
/** How far the bright line swings, as a share of the height. */
export const SWING = 0.33;
/** How quickly the lines around it settle. With this swing they press together but can never cross. */
const REACH = 0.3;

/** One line across the frame, level at both edges. `at` is where it sits, 0 to 1; `swing` how far it bends. */
export function lineSegments(shape: number[], { width: w, height: h }: Frame, at = 0.5, swing = SWING): { start: Point; segments: Segment[] } {
  const y = at * h;
  const most = Math.max(0.35, ...shape.slice(0, TURNS).map(Math.abs)); // a shy essay still gets a proper bend
  const turns: Point[] = Array.from({ length: TURNS }, (_, i) => [w * (0.25 + (0.5 * i) / (TURNS - 1) + (shape[i + 4] ?? 0) * 0.05), y + ((shape[i] ?? 0) / most) * swing * h]);
  const pts: Point[] = [[0, y], ...turns, [w, y]];
  const segments: Segment[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [b, c] = [pts[i], pts[i + 1]];
    const slope = (k: number): number => {
      if (k === 0 || k === pts.length - 1) return 0;
      const [p, q, r] = [pts[k - 1], pts[k], pts[k + 1]];
      // Level at a peak, so the line never swings past its turns.
      return (q[1] - p[1]) * (r[1] - q[1]) <= 0 ? 0 : (r[1] - p[1]) / (r[0] - p[0]);
    };
    const dx = (c[0] - b[0]) * 0.42;
    segments.push([[b[0] + dx, b[1] + dx * slope(i)], [c[0] - dx, c[1] - dx * slope(i + 1)], c]);
  }
  return { start: [0, y], segments };
}

/** Always odd, so one line sits exactly in the middle. */
export const rulesFor = (minutes: number) => (minutes <= 4 ? 13 : minutes <= 8 ? 17 : minutes <= 14 ? 21 : 27);

/** Every ruled line of a cover, top to bottom, with how far each one bends. */
export function ruling(count: number): Array<{ at: number; swing: number; bright: boolean }> {
  const middle = (count - 1) / 2;
  return Array.from({ length: count }, (_, k) => {
    const at = (k + 0.5) / count;
    return { at, swing: SWING * Math.exp(-((at - 0.5) ** 2) / (2 * REACH ** 2)), bright: k === middle };
  });
}

const n = (v: number) => Math.round(v * 10) / 10;

export function linePath(shape: number[], frame: Frame, at?: number, swing?: number): string {
  const { start, segments } = lineSegments(shape, frame, at, swing);
  // Runs a little past both edges, so round-off never leaves a gap between two days.
  return `M-4 ${n(start[1])}H0${segments.map((s) => `C${s.map((p) => `${n(p[0])} ${n(p[1])}`).join(" ")}`).join("")}h4`;
}

/** The whole drawing as two paths: the ruled lines, and the bright one. */
export function coverPaths(shape: number[], frame: Frame, count: number): { rules: string; line: string } {
  const all = ruling(count);
  return {
    rules: all.filter((r) => !r.bright).map((r) => linePath(shape, frame, r.at, r.swing)).join(""),
    line: linePath(shape, frame),
  };
}
