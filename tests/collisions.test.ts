import { describe, expect, it } from "vitest";
import { findEssayCollisions, findTextCollisions, scoreEssayCollisions, type IdeaItem } from "@/lib/collisions";
import { getCorpus } from "@/lib/corpus";
import { createHighlight, createNote } from "@/lib/ideas";
import { signUp } from "./helpers";

describe("idea collisions", () => {
  it("finds related thoughts from other essays and never from the current one", async () => {
    const { user } = await signUp("collider");
    const c = await getCorpus();
    const byDomain = (d: string) => c.essays.filter((e) => e.domain === d);
    const [current, other] = byDomain("progress");
    const unrelated = byDomain("culture")[0];
    // A thought written on another essay, about the current essay's own subject.
    const own = c.essays[c.index.get(current.id)!];
    await createNote(user, { essayId: other.id, body: `${own.title}. ${own.excerpt}` });
    await createNote(user, { essayId: current.id, body: `${own.title}. ${own.excerpt}` }); // same essay: must be excluded
    await createHighlight(user, { essayId: unrelated.id, quote: "The sonnet's volta turns the poem's argument in its final lines.", startOffset: 0, endOffset: 10 });

    const found = await findEssayCollisions(user.id, current.id);
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((f) => f.essayId !== current.id)).toBe(true);
    expect(found[0].essayId).toBe(other.id);
    expect(found[0].score).toBeGreaterThanOrEqual(0.42);
    expect(found.some((f) => f.essayId === unrelated.id)).toBe(false);

    const live = await findTextCollisions(user.id, own.excerpt, current.id);
    expect(live.every((f) => f.essayId !== current.id)).toBe(true);
    expect(live.some((f) => f.essayId === other.id)).toBe(true);
  });

  it("scores against passages, not only the whole essay", () => {
    const unit = (i: number) => Float32Array.from({ length: 4 }, (_, k) => (k === i ? 1 : 0));
    const items: IdeaItem[] = [{ kind: "note", id: 1, essayId: 9, text: "x", note: null, createdAt: 0, vec: unit(2) }];
    const out = scoreEssayCollisions(items, { id: 1, vec: unit(0), passages: [{ blockStart: 3, blockEnd: 4, text: "p", vec: unit(2) }] });
    expect(out).toHaveLength(1);
    expect(out[0].passage?.blockStart).toBe(3);
  });
});
