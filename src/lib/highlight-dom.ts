"use client";

import { sentencesIn } from "@/lib/sentences";

/** Highlights are stored as character ranges over the article's textContent. */

export function offsetOf(root: Node, node: Node, offset: number): number {
  const r = document.createRange();
  r.selectNodeContents(root);
  r.setEnd(node, offset);
  return r.toString().length;
}

export interface Mark {
  id: number;
  startOffset: number;
  endOffset: number;
  quote: string;
  noted: boolean;
}

export function clearMarks(root: HTMLElement): void {
  for (const m of Array.from(root.querySelectorAll("mark[data-hid]"))) m.replaceWith(...Array.from(m.childNodes));
  root.normalize();
}

/** Re-anchor by quote if the stored offsets ever drift. */
function resolve(full: string, m: Mark): [number, number] | null {
  if (full.slice(m.startOffset, m.endOffset) === m.quote) return [m.startOffset, m.endOffset];
  const idx = full.indexOf(m.quote);
  return idx === -1 ? null : [idx, idx + m.quote.length];
}

export function applyMarks(root: HTMLElement, marks: Mark[]): void {
  clearMarks(root);
  const full = root.textContent ?? "";
  for (const m of marks) {
    const range = resolve(full, m);
    if (!range) continue;
    const [start, end] = range;
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
    let pos = 0;
    for (const t of nodes) {
      const len = t.data.length;
      const a = Math.max(start, pos);
      const b = Math.min(end, pos + len);
      if (a < b && /\S/.test(t.data.slice(a - pos, b - pos))) {
        let node = t;
        if (a - pos > 0) node = node.splitText(a - pos);
        if (b - a < node.data.length) node.splitText(b - a);
        const mark = document.createElement("mark");
        mark.dataset.hid = String(m.id);
        if (m.noted) mark.dataset.noted = "1";
        node.replaceWith(mark);
        mark.appendChild(node);
      }
      pos += len;
      if (pos >= end) break;
    }
  }
}

/* ── choosing a sentence ── */

/** A stretch of the article's textContent. */
export interface Span {
  start: number;
  end: number;
  quote: string;
}

/** Every sentence in the article, block by block, without the space around it. */
function sentences(root: HTMLElement): Span[] {
  const out: Span[] = [];
  for (const block of Array.from(root.querySelectorAll<HTMLElement>("[data-b]"))) {
    if (block.querySelector("[data-b]") || block.closest("pre")) continue;
    const text = block.textContent ?? "";
    if (!text.trim()) continue;
    const from = offsetOf(root, block, 0);
    for (const { start, end } of sentencesIn(text)) out.push({ start: from + start, end: from + end, quote: text.slice(start, end) });
  }
  return out;
}

export function rangeOf(root: HTMLElement, { start, end }: Pick<Span, "start" | "end">): Range | null {
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let pos = 0;
  let open = false;
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const len = n.data.length;
    if (!open && start < pos + len) {
      range.setStart(n, start - pos);
      open = true;
    }
    if (open && end <= pos + len) {
      range.setEnd(n, end - pos);
      return range;
    }
    pos += len;
  }
  return null;
}

/** The sentence under a tap, or null when the tap missed the words. */
export function sentenceAt(root: HTMLElement, x: number, y: number): Span | null {
  const at = document.caretPositionFromPoint?.(x, y);
  const old = at ? null : (document as { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(x, y);
  const node = at?.offsetNode ?? old?.startContainer;
  if (!node || !root.contains(node)) return null;
  const offset = offsetOf(root, node, at?.offset ?? old!.startOffset);
  return sentences(root).find((s) => offset >= s.start && offset <= s.end) ?? null;
}

/** Where to start: the first sentence that begins in the upper part of the screen. */
export function sentenceInView(root: HTMLElement): Span | null {
  const all = sentences(root);
  const top = (s: Span) => rangeOf(root, s)?.getBoundingClientRect().top ?? 0;
  // Sentences run down the page in order, so this can be a binary search.
  let [lo, hi] = [0, all.length - 1];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (top(all[mid]) >= window.innerHeight * 0.2) hi = mid;
    else lo = mid + 1;
  }
  return all[lo] ?? null;
}

export function sentenceBeside(root: HTMLElement, from: Span, by: 1 | -1): Span | null {
  const all = sentences(root);
  const next = all[all.findIndex((s) => s.start === from.start) + by] ?? null;
  if (next) rangeOf(root, next)?.startContainer.parentElement?.scrollIntoView({ block: "nearest" });
  return next;
}

/** Shows the chosen sentence without touching the article's markup. */
export function paint(root: HTMLElement | null, span: Span | null): void {
  const range = root && span ? rangeOf(root, span) : null;
  if (typeof CSS !== "undefined" && "highlights" in CSS) {
    if (range) CSS.highlights.set("keep", new Highlight(range));
    else CSS.highlights.delete("keep");
    return;
  }
  // Safari before 17.2: an ordinary selection says the same thing.
  const sel = window.getSelection();
  if (range) {
    sel?.removeAllRanges();
    sel?.addRange(range);
  }
}
