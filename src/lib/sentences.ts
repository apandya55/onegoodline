let segmenter: Intl.Segmenter | undefined;

/**
 * Where each sentence starts and ends, without the space around it. Line breaks in a page's HTML are only
 * formatting, but the segmenter reads one as the end of a sentence, so they are treated as spaces.
 */
export function sentencesIn(text: string): Array<{ start: number; end: number }> {
  segmenter ??= new Intl.Segmenter("en", { granularity: "sentence" });
  const out: Array<{ start: number; end: number }> = [];
  for (const { segment, index } of segmenter.segment(text.replace(/[\n\r\u0085\u2028\u2029]/g, " "))) {
    const body = segment.trim();
    if (body.length < 3) continue;
    const start = index + segment.indexOf(body);
    // "and, lo! in a moment", "e.g. this": a sentence doesn't start with a small letter, so the last one hasn't ended.
    const last = out.at(-1);
    if (last && /^\p{Ll}/u.test(body)) {
      last.end = start + body.length;
      continue;
    }
    out.push({ start, end: start + body.length });
  }
  return out;
}
