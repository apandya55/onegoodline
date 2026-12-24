/** Turns something a reader kept into a question: the same line with its most telling words missing. */
export interface Cloze {
  before: string;
  hidden: string;
  after: string;
}

const MAX_CHARS = 280;
const COMMON = new Set(
  "about above after again against almost also although always among another because been before being below between both came come could does doing down during each either else enough even ever every first from further good great have having here hers himself himself into itself just know less like made make many might more most much must myself never next none nothing often once only other others ought ourselves over people perhaps quite rather really same shall should since some someone something still such take than that their theirs them themselves then there these they thing things think this those though through thus together under until upon very want well were what when where whether which while whom whose will with within without would your yours yourself".split(" "),
);

/** The first sentence or two of a long passage: enough to recognise, short enough to answer. */
export function shorten(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_CHARS) return clean;
  let out = "";
  for (const { segment } of new Intl.Segmenter("en", { granularity: "sentence" }).segment(clean)) {
    if (out && (out + segment).length > MAX_CHARS) break;
    out += segment;
  }
  if (out.length <= MAX_CHARS) return out.trim();
  return `${out.slice(0, out.lastIndexOf(" ", MAX_CHARS - 1))}…`;
}

/** Hides one word, or two that sit side by side. Null when the line is too short to ask about. */
export function cloze(text: string): Cloze | null {
  const line = shorten(text);
  const words = [...line.matchAll(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu)].map((m) => ({ text: m[0], at: m.index, end: m.index + m[0].length }));
  if (words.length < 6) return null;
  const weight = (i: number) => {
    const w = words[i]?.text.toLowerCase();
    if (!w || w.length < 4 || COMMON.has(w)) return 0;
    return Math.min(w.length, 10);
  };
  let best = { score: 0, from: 0, to: 0 };
  for (let i = 1; i < words.length; i++) {
    // Leaning on the end of the line leaves the reader enough of a run-up to answer.
    const lean = 1 + 0.35 * (i / words.length);
    const one = weight(i) * lean;
    if (one > best.score) best = { score: one, from: i, to: i };
    const joined = i + 1 < words.length && line.slice(words[i].end, words[i + 1].at) === " ";
    const two = joined && weight(i + 1) ? (weight(i) ? (weight(i) + weight(i + 1)) * 0.75 * lean : 0) : 0;
    if (two > best.score) best = { score: two, from: i, to: i + 1 };
  }
  if (best.score === 0) return null;
  const start = words[best.from].at;
  const end = words[best.to].end;
  return { before: line.slice(0, start), hidden: line.slice(start, end), after: line.slice(end) };
}
