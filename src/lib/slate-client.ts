import { formatByline } from "@/lib/format";
/** The reading times on offer, shared by Today and the library. */
export type Win = "5" | "10" | "20" | "any";
export const WINDOWS: Array<{ key: Win; label: string }> = [
  { key: "5", label: "5 min" },
  { key: "10", label: "10 min" },
  { key: "20", label: "20+ min" },
  { key: "any", label: "Any" },
];
/** "Classic essays" is our own shelf, so only the author is worth naming there. */
export const isClassic = (e: { sourceName: string }) => e.sourceName === "Classic essays";
export const byline = (c: { author: string | null; sourceName: string }) => (c.author && isClassic(c) ? c.author : formatByline(c.author, c.sourceName));
