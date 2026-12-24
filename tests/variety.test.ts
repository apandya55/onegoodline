import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CorpusEssay } from "@/lib/corpus";
import { getSlate, type Card, type GuestSignal } from "@/lib/taste";

const DAY = 86_400_000;
const START = Date.UTC(2027, 0, 4, 12);

/** Shaped like the public library: one engineer's blog is most of it, a planning site is next, and then a few old essays. */
const library = vi.hoisted(() => {
  const essays: Array<Record<string, unknown>> = [];
  const vectors: Float32Array[] = [];
  const add = (sourceId: number, sourceName: string, author: (n: number) => string, domain: (n: number) => string, count: number) => {
    for (let n = 0; n < count; n++) {
      // Something all essays share, something the source shares, and the essay's own topics.
      const v = new Float32Array(40);
      v[0] = 0.35;
      v[sourceId] = 0.65;
      v[sourceId * 10 + (n % 7)] += 0.5;
      v[sourceId * 10 + (n % 9)] += 0.4;
      const length = Math.hypot(...v);
      vectors.push(v.map((x) => x / length));
      essays.push({ id: sourceId * 1000 + n, sourceId, sourceName, title: `${sourceName} ${n}`, author: author(n), domain: domain(n), readMinutes: 3 + (n % 4), wordCount: 900, excerpt: "", url: "https://example.com", publishedAt: null, image: null, open: true, shape: [] });
    }
  };
  add(1, "Engineer", () => "One Engineer", () => "technology", 120);
  add(2, "Towns", (n) => `Planner ${"ABCDE"[n % 5]}`, () => "progress", 60);
  add(3, "Classics", (n) => `Author ${"ABCD"[n % 4]}`, (n) => ["culture", "philosophy", "thinking", "economics"][n % 4], 14);
  return { essays, vectors, index: new Map(essays.map((e, i) => [e.id as number, i])), version: "test" };
});
vi.mock("@/lib/corpus", () => ({ getCorpus: async () => library as unknown as { essays: CorpusEssay[]; vectors: Float32Array[]; index: Map<number, number>; version: string } }));

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: START }));
afterEach(() => void vi.useRealTimers());

/** Opens Today once a day and does what `act` says with the picks. Returns what was read. */
async function visit(days: number, act: (items: Card[], day: number) => Array<Partial<GuestSignal> & { essayId: number }>, guest: GuestSignal[] = []): Promise<Card[]> {
  const top: Card[] = [];
  for (let day = 0; day < days; day++) {
    const at = START + day * DAY;
    vi.setSystemTime(at);
    const { items } = await getSlate({ userId: null, guest, window: "5", limit: 5, readable: true, tz: "America/New_York" });
    top.push(items[0]);
    guest = [...act(items, day).map((s) => ({ reaction: null, bailed: false, maxScroll: 0, saved: false, at, ...s })), ...guest];
  }
  return top;
}
const longestRun = (values: string[]) => values.reduce((r, v, i) => ({ now: v === values[i - 1] ? r.now + 1 : 1, most: Math.max(r.most, v === values[i - 1] ? r.now + 1 : 1) }), { now: 0, most: 0 }).most;

describe("one pick a day, day after day", () => {
  it("moves between sources for someone who reads every top pick, wherever they start", async () => {
    for (const first of ["Engineer", "Towns", "Classics"]) {
      const start = library.essays.find((e) => e.sourceName === first)!.id as number;
      const top = await visit(40, (items) => [{ essayId: items[0].id, maxScroll: 1 }], [{ essayId: start, reaction: "worth", bailed: false, maxScroll: 1, saved: false, at: START - DAY }]);
      expect(longestRun([first, ...top.map((c) => c.sourceName)])).toBeLessThanOrEqual(3);
      expect(longestRun(top.map((c) => c.author!))).toBe(1);
      for (let week = 0; week + 7 <= 28; week += 7) expect(new Set(top.slice(week, week + 7).map((c) => c.sourceName)).size).toBeGreaterThan(1);
      expect(new Set(top.map((c) => c.id)).size).toBe(40);
    }
  });

  it("offers something new each day to someone who hasn't opened the last one", async () => {
    const liked = [{ essayId: 3000, reaction: "sparked" as const, bailed: false, maxScroll: 1, saved: false, at: START - 9 * DAY }];
    for (const guest of [[], liked]) {
      const top = await visit(5, () => [], guest);
      expect(new Set(top.map((c) => c.id)).size).toBe(5);
    }
    expect(new Set((await visit(6, () => [])).map((c) => c.domain)).size).toBe(6);
  });

  it("keeps the same pick all day, until 3 in the morning where the reader is", async () => {
    const at = async (time: string) => {
      vi.setSystemTime(new Date(time));
      return (await getSlate({ userId: null, window: "5", limit: 1, readable: true, tz: "America/New_York" })).items[0].id;
    };
    const morning = await at("2027-01-04T08:00:00-05:00");
    expect(await at("2027-01-04T23:59:00-05:00")).toBe(morning);
    expect(await at("2027-01-05T02:59:00-05:00")).toBe(morning);
    expect(await at("2027-01-05T03:01:00-05:00")).not.toBe(morning);
  });

  it("is the same pick however many are asked for, so Today, the widget and the morning nudge agree", async () => {
    const guest = [3001, 1001].map((essayId) => ({ essayId, reaction: "worth" as const, bailed: false, maxScroll: 1, saved: false, at: START - DAY }));
    for (let day = 0; day < 10; day++) {
      vi.setSystemTime(START + day * DAY);
      for (const signals of [[], guest]) {
        const tops = await Promise.all([1, 5, 10].map(async (limit) => (await getSlate({ userId: null, guest: signals, window: "5", limit, readable: true })).items[0].id));
        expect(new Set(tops).size).toBe(1);
      }
    }
  });

  it("doesn't bring back a source someone keeps swapping away, just for variety", async () => {
    const at = START - 2 * DAY;
    const swapped = [1001, 1002, 1003, 2001, 2002, 2003].map((essayId) => ({ essayId, reaction: null, bailed: true, maxScroll: 0.1, saved: false, at }));
    const liked = [3001, 3002].map((essayId) => ({ essayId, reaction: "worth" as const, bailed: false, maxScroll: 1, saved: false, at: START - DAY }));
    const top = await visit(6, (items) => [{ essayId: items[0].id, reaction: "worth", maxScroll: 1 }], [...liked, ...swapped]);
    expect(top.map((c) => c.sourceName)).toEqual(Array(6).fill("Classics"));
  });

  it("says so when a pick is unlike anything they have read", async () => {
    const top = await visit(8, (items) => [{ essayId: items[0].id, maxScroll: 1 }], [{ essayId: 3000, reaction: "worth", bailed: false, maxScroll: 1, saved: false, at: START - DAY }]);
    const change = top.find((c) => c.sourceName !== "Classics")!;
    expect(change.reason).toBe("Something different from what you have read so far");
  });
});
