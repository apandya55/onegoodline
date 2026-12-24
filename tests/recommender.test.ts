import { beforeAll, describe, expect, it } from "vitest";
import { getCorpus } from "@/lib/corpus";
import { inWindow, isExploreSlot, rankSlate, scoreAll, WINDOWS, type TimeWindow } from "@/lib/recommender";
import { recordBail, recordOpen, recordReaction } from "@/lib/reading";
import { getSlate, loadUserTaste, rankInputFor } from "@/lib/taste";
import { dot } from "@/lib/vector";
import { signUp } from "./helpers";

let loaded: Awaited<ReturnType<typeof getCorpus>>;
const corpus = () => loaded;
const vecOf = (id: number) => loaded.vectors[loaded.index.get(id)!];
const meanSim = (ids: number[], target: number) => ids.reduce((a, id) => a + dot(vecOf(id), vecOf(target)), 0) / ids.length;

describe("recommender on the real corpus", () => {
  beforeAll(async () => {
    loaded = await getCorpus();
    expect(corpus().essays.length).toBeGreaterThanOrEqual(100);
  });

  it("time windows strictly respect their bounds", async () => {
    const bounds: Record<string, [number, number]> = { "5": [0, 6], "10": [7, 14], "20": [15, Infinity] };
    for (const w of ["5", "10", "20"] as TimeWindow[]) {
      const slate = await getSlate({ userId: null, window: w, limit: 10 });
      expect(slate.items.length).toBeGreaterThan(0);
      for (const item of slate.items) {
        expect(item.readMinutes).toBeGreaterThanOrEqual(bounds[w][0]);
        expect(item.readMinutes).toBeLessThanOrEqual(bounds[w][1]);
      }
      // scoreAll covers the whole window, not just the slate
      const input = await rankInputFor(await loadUserTaste(null), w, [], 10);
      for (const s of scoreAll(input)) expect(inWindow(corpus().essays[corpus().index.get(s.essayId)!].readMinutes, w)).toBe(true);
    }
    expect(WINDOWS["20"].min).toBe(15);
  });

  it("a Sparked rating pulls the next slate toward that essay", async () => {
    const { user } = await signUp("sparker");
    const before = (await getSlate({ userId: user.id, window: "any", limit: 10 })).items.map((i) => i.id);
    const target = corpus().essays.find((e) => e.domain === "history" && !before.includes(e.id))!.id;
    await recordReaction(user.id, target, "sparked");
    const after = await getSlate({ userId: user.id, window: "any", limit: 10 });
    const exploitAfter = after.items.filter((i) => i.slot === "exploit").map((i) => i.id);
    expect(meanSim(exploitAfter, target)).toBeGreaterThan(meanSim(before, target));
    expect(after.items.every((i) => i.id !== target)).toBe(true); // rated essays are not re-recommended
    expect(after.items[0].reason).toMatch(/sparked an idea/);
  });

  it("a Bailout pushes similar essays down the ranking", async () => {
    const { user } = await signUp("bailer");
    const anchor = corpus().essays.find((e) => e.domain === "technology")!.id;
    await recordReaction(user.id, anchor, "worth"); // give the reader a positive taste first
    const target = corpus().essays.find((e) => e.domain === "technology" && e.id !== anchor)!.id;
    const neighbours = corpus()
      .essays.filter((e) => e.id !== target && e.id !== anchor)
      .map((e) => ({ id: e.id, s: dot(vecOf(e.id), vecOf(target)) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 8)
      .map((n) => n.id);
    const rankOf = async () => {
      const all = scoreAll(await rankInputFor(await loadUserTaste(user.id), "any", [], 10)).map((s) => s.essayId);
      return neighbours.reduce((a, id) => a + all.indexOf(id), 0) / neighbours.length;
    };
    const before = await rankOf();
    await recordOpen(user.id, target);
    const { next } = await recordBail(user.id, target, "any");
    expect(await rankOf()).toBeGreaterThan(before);
    expect(next).not.toBeNull();
    expect(next!.id).not.toBe(target);
  });

  it("wildcards bring in domains outside recent reads, and MMR never stacks an author", async () => {
    const { user } = await signUp("explorer");
    const tech = corpus().essays.filter((e) => e.domain === "technology").slice(0, 5);
    for (const e of tech) {
      await recordOpen(user.id, e.id);
      await recordReaction(user.id, e.id, "worth");
    }
    const taste = await loadUserTaste(user.id);
    expect(taste.recentDomains.every((d) => d === "technology")).toBe(true);
    for (const w of ["any", "10", "20"] as TimeWindow[]) {
      const slate = rankSlate(await rankInputFor(taste, w, [], 10));
      const explore = slate.filter((s) => s.slot === "explore");
      expect(explore.length).toBe(slate.filter((_, k) => isExploreSlot(k + 1)).length);
      expect(explore.length).toBeGreaterThanOrEqual(1);
      for (const s of explore) {
        expect(corpus().essays[corpus().index.get(s.essayId)!].domain).not.toBe("technology");
        expect(s.reason).toMatch(/ for a change, away from what you usually read$/);
      }
      for (let k = 1; k < slate.length; k++) {
        const a = corpus().essays[corpus().index.get(slate[k - 1].essayId)!];
        const b = corpus().essays[corpus().index.get(slate[k].essayId)!];
        expect((a.author ?? a.sourceName).toLowerCase()).not.toBe((b.author ?? b.sourceName).toLowerCase());
      }
    }
    // Exact 30% explore schedule: slots 4, 7, 10 of ten; the hero is never a wildcard.
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((k) => isExploreSlot(k))).toEqual([4, 7, 10]);
  });

  it("cold start gives a balanced multi-domain slate", async () => {
    const slate = await getSlate({ userId: null, window: "any", limit: 10 });
    expect(slate.coldStart).toBe(true);
    expect(new Set(slate.items.map((i) => i.domain)).size).toBeGreaterThanOrEqual(6);
  });
});
