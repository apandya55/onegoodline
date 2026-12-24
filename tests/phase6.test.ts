import { beforeAll, describe, expect, it } from "vitest";
import { GET as essayGet } from "@/app/api/essays/[id]/route";
import { POST as merge } from "@/app/api/guest/merge/route";
import { GET as health } from "@/app/api/health/route";
import { PATCH as patchMe } from "@/app/api/me/route";
import { PATCH as patchNote } from "@/app/api/notes/[id]/route";
import { GET as getNotes, POST as postNote } from "@/app/api/notes/route";
import { POST as postInteraction } from "@/app/api/interactions/route";
import { GET as recsGet, POST as recsPost } from "@/app/api/recommendations/route";
import { getAuth } from "@/lib/auth";
import { getCorpus } from "@/lib/corpus";
import { dot } from "@/lib/vector";
import { getShelf, getPublicNote } from "@/lib/shelf";
import { loadUserTaste } from "@/lib/taste";
import { DISCOVERY, isExploreSlot } from "@/lib/recommender";
import { params, req, signUp } from "./helpers";

type SlateJson = { coldStart: boolean; items: Array<{ id: number; slot: string; reason: string }> };
const ids = (s: SlateJson) => s.items.map((i) => i.id);
const now = Date.now();

describe("guest sandbox: ephemeral signals re-rank live", () => {
  it("a guest Sparked rating shifts the slate toward that essay, with nothing stored", async () => {
    const c = await getCorpus();
    const base: SlateJson = await (await recsPost(req("/api/recommendations", { method: "POST", body: { window: "any", guest: [] } }))).json();
    expect(base.coldStart).toBe(true);
    const target = c.essays.find((e) => e.domain === "history")!;
    const tv = c.vectors[c.index.get(target.id)!];
    const after: SlateJson = await (
      await recsPost(req("/api/recommendations", { method: "POST", body: { window: "any", guest: [{ essayId: target.id, reaction: "sparked", bailed: false, maxScroll: 1, saved: false, at: now }] } }))
    ).json();
    expect(after.coldStart).toBe(false);
    expect(ids(after)).not.toEqual(ids(base));
    expect(ids(after)).not.toContain(target.id); // already read
    const sim = (s: SlateJson) => {
      const exploit = s.items.filter((i) => i.slot === "exploit");
      return exploit.reduce((a, i) => a + dot(tv, c.vectors[c.index.get(i.id)!]), 0) / exploit.length;
    };
    expect(sim(after)).toBeGreaterThan(sim(base) + 0.1);
    expect(after.items[0].reason).toMatch(new RegExp(target.title.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });

  it("a guest bailout pushes similar essays down", async () => {
    const c = await getCorpus();
    const liked = c.essays.find((e) => e.domain === "science")!;
    const bailed = c.essays.find((e) => e.domain === "science" && e.id !== liked.id)!;
    const bv = c.vectors[c.index.get(bailed.id)!];
    const like = { essayId: liked.id, reaction: "sparked", bailed: false, maxScroll: 1, saved: false, at: now };
    const one: SlateJson = await (await recsPost(req("/api/recommendations", { method: "POST", body: { window: "any", guest: [like] } }))).json();
    const two: SlateJson = await (
      await recsPost(req("/api/recommendations", { method: "POST", body: { window: "any", guest: [like, { essayId: bailed.id, reaction: null, bailed: true, maxScroll: 0.05, saved: false, at: now }] } }))
    ).json();
    const near = (s: SlateJson) => s.items.slice(0, 5).reduce((a, i) => a + dot(bv, c.vectors[c.index.get(i.id)!]), 0);
    expect(near(two)).toBeLessThan(near(one));
  });

  it("a signed-in reader's own history wins over any guest payload", async () => {
    const u = await signUp("sandbox-owner");
    const plain: SlateJson = await (await recsGet(req("/api/recommendations?window=any", { cookie: u.cookie }))).json();
    const spoof: SlateJson = await (
      await recsPost(req("/api/recommendations", { method: "POST", cookie: u.cookie, body: { window: "any", guest: [{ essayId: plain.items[0].id, reaction: "sparked", bailed: false, maxScroll: 1, saved: false, at: now }] } }))
    ).json();
    expect(ids(spoof)).toEqual(ids(plain));
  });

  it("rejects malformed guest payloads", async () => {
    const r = await recsPost(req("/api/recommendations", { method: "POST", body: { window: "any", guest: [{ essayId: -1, at: "x" }] } }));
    expect(r.status).toBe(400);
  });
});

describe("discovery dial", () => {
  it("sets the exact exploit/explore schedule, hero always exploit", () => {
    const explore = (d: keyof typeof DISCOVERY, n: number) =>
      Array.from({ length: n }, (_, i) => i + 1).filter((k) => isExploreSlot(k, DISCOVERY[d].share, DISCOVERY[d].offset));
    expect(explore("balanced", 10)).toEqual([4, 7, 10]);
    expect(explore("wildcard", 10)).toEqual([2, 4, 6, 8, 10]);
    expect(explore("focused", 20)).toEqual([5, 12, 19]);
    for (const d of ["focused", "balanced", "wildcard"] as const) {
      expect(explore(d, 20)).not.toContain(1);
      expect(explore(d, 5).length).toBeGreaterThanOrEqual(1); // a wildcard in the first five, always
    }
  });

  it("changes the live slate for a guest", async () => {
    const run = async (discovery: string) =>
      (await (await recsPost(req("/api/recommendations", { method: "POST", body: { window: "any", discovery, guest: [{ essayId: (await getCorpus()).essays[3].id, reaction: "sparked", bailed: false, maxScroll: 1, saved: false, at: now }] } }))).json()) as SlateJson;
    const count = (s: SlateJson) => s.items.filter((i) => i.slot === "explore").length;
    expect(count(await run("focused"))).toBe(1);
    expect(count(await run("balanced"))).toBe(3);
    expect(count(await run("wildcard"))).toBe(5);
  });
});

describe("guest history merges into the new account", () => {
  it("imports once, isolates per user, and counts as calibration", async () => {
    const c = await getCorpus();
    const alice = await signUp("merge-alice");
    const bob = await signUp("merge-bob");
    const signals = [
      { essayId: c.essays[10].id, reaction: "sparked", bailed: false, maxScroll: 0.95, saved: false, at: now - 5000 },
      { essayId: c.essays[11].id, reaction: null, bailed: true, maxScroll: 0.04, saved: false, at: now - 4000 },
    ];
    expect((await merge(req("/api/guest/merge", { method: "POST", body: { signals } }))).status).toBe(401);
    const r = await (await merge(req("/api/guest/merge", { method: "POST", cookie: alice.cookie, body: { signals } }))).json();
    expect(r.merged).toBe(2);
    const again = await (await merge(req("/api/guest/merge", { method: "POST", cookie: alice.cookie, body: { signals } }))).json();
    expect(again.merged).toBe(0);
    const taste = await loadUserTaste(alice.user.id);
    expect(taste.profile.pos).not.toBeNull();
    expect(taste.profile.neg).not.toBeNull();
    expect((await loadUserTaste(bob.user.id)).profile.pos).toBeNull();
    const slate: SlateJson & { needsCalibration: boolean } = await (await recsGet(req("/api/recommendations?window=any", { cookie: alice.cookie }))).json();
    expect(slate.needsCalibration).toBe(false);
  });
});

describe("standalone Idea Vault notes connect across the corpus", () => {
  it("returns the semantically matching essay and the reader's own related note, never another reader's", async () => {
    const c = await getCorpus();
    const me = await signUp("vault-quick");
    const other = await signUp("vault-other");
    const essay = c.essays.find((e) => e.excerpt.length > 120)!;
    const thought = `${essay.title}. ${essay.excerpt}`;
    await postNote(req("/api/notes", { method: "POST", cookie: other.cookie, body: { essayId: null, body: thought } }));
    const first = await postNote(req("/api/notes", { method: "POST", cookie: me.cookie, body: { essayId: null, body: `My take: ${essay.excerpt}` } }));
    expect(first.status).toBe(201);
    const res = await postNote(req("/api/notes", { method: "POST", cookie: me.cookie, body: { essayId: null, body: thought } }));
    const { note, connections } = await res.json();
    expect(note.essayId).toBeNull();
    expect(connections.essays[0].id).toBe(essay.id);
    expect(connections.essays[0].score).toBeGreaterThan(0.5);
    for (let i = 1; i < connections.essays.length; i++) expect(connections.essays[i - 1].score).toBeGreaterThanOrEqual(connections.essays[i].score);
    expect(connections.ideas.length).toBe(1); // my earlier note, not the other reader's, not itself
    expect(connections.ideas[0].text).toMatch(/^My take/);
    const vault = await (await getNotes(req("/api/notes", { cookie: me.cookie }))).json();
    expect(vault.total).toBe(2);
  });
});

describe("share links and shelves never expose private data", () => {
  it("private notes stay off share URLs, the OG card source and other readers' views", async () => {
    const c = await getCorpus();
    const alice = await signUp("share-alice");
    const bob = await signUp("share-bob");
    const essayId = c.essays[20].id;
    await postInteraction(req("/api/interactions", { method: "POST", cookie: alice.cookie, body: { action: "react", essayId, reaction: "sparked" } }));
    const priv = await (await postNote(req("/api/notes", { method: "POST", cookie: alice.cookie, body: { essayId, body: "a private thought about this" } }))).json();
    expect(await getPublicNote(priv.note.id, essayId)).toBeNull();
    const asBob = await (await essayGet(req(`/api/essays/${essayId}`, { cookie: bob.cookie }), params({ id: String(essayId) }))).json();
    expect(JSON.stringify(asBob)).not.toContain("a private thought");
    expect((await patchNote(req(`/api/notes/${priv.note.id}`, { method: "PATCH", cookie: bob.cookie, body: { isPublic: true } }), params({ id: String(priv.note.id) }))).status).toBe(403);
    expect(await getShelf("share-alice")).toBeNull();

    await patchNote(req(`/api/notes/${priv.note.id}`, { method: "PATCH", cookie: alice.cookie, body: { isPublic: true } }), params({ id: String(priv.note.id) }));
    expect((await getPublicNote(priv.note.id, essayId))?.body).toBe("a private thought about this");
    expect(await getPublicNote(priv.note.id, essayId + 1)).toBeNull(); // only on its own essay's link
  });

  it("validates profile edits", async () => {
    const u = await signUp("profile-check");
    expect((await patchMe(req("/api/me", { method: "PATCH", cookie: u.cookie, body: { bio: "x".repeat(161) } }))).status).toBe(400);
    expect((await patchMe(req("/api/me", { method: "PATCH", body: { isPublicShelf: true } }))).status).toBe(401);
    const ok = await (await patchMe(req("/api/me", { method: "PATCH", cookie: u.cookie, body: { bio: "Reads about cities", isPublicShelf: true } }))).json();
    expect(ok.user).toMatchObject({ bio: "Reads about cities", isPublicShelf: true });
    expect((await getShelf("profile-check"))?.bio).toBe("Reads about cities");
  });
});

describe("optional invite code", () => {
  beforeAll(() => {
    process.env.INVITE_CODE = "garden-party";
  });
  it("blocks sign-up without the code and allows it with the code", async () => {
    const body = { email: "invitee@example.com", password: "correct-horse-battery", name: "Invitee", handle: "invitee" };
    await expect(getAuth().api.signUpEmail({ body, headers: new Headers() })).rejects.toThrow(/invite code/i);
    await expect(getAuth().api.signUpEmail({ body, headers: new Headers({ "x-invite-code": "wrong" }) })).rejects.toThrow(/invite code/i);
    const ok = await getAuth().api.signUpEmail({ body, headers: new Headers({ "x-invite-code": "garden-party" }) });
    expect(ok.user.email).toBe("invitee@example.com");
    delete process.env.INVITE_CODE;
  });
});

describe("health", () => {
  it("reports database, feeds, embedded essays and model state", async () => {
    const r = await health(req("/api/health"));
    expect(r.status).toBe(200);
    const h = await r.json();
    expect(h.db).toBe("ok");
    expect(h.feeds.active).toBeGreaterThanOrEqual(20);
    expect(h.essays.embedded).toBeGreaterThanOrEqual(100);
    expect(["cold", "loading", "ready"]).toContain(h.model.state);
  });

  it("stays up and says so when the database can't be reached or doesn't answer", async () => {
    const g = globalThis as unknown as { __db?: unknown };
    const open = g.__db;
    const never = new Promise(() => undefined);
    const stuck: object = new Proxy(() => stuck, { get: (_t, key) => (key === "then" ? never.then.bind(never) : stuck) });
    try {
      for (const db of [undefined, { db: stuck }]) {
        g.__db = db;
        const started = Date.now();
        const r = await health(req("/api/health"));
        expect(r.status).toBe(200);
        expect((await r.json()).db).toBe("error");
        expect(Date.now() - started).toBeLessThan(4500);
      }
    } finally {
      g.__db = open;
    }
  });
});
