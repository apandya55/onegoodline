import { beforeAll, describe, expect, it } from "vitest";
import { GET as getCollisions } from "@/app/api/essays/[id]/collisions/route";
import { GET as getEssay } from "@/app/api/essays/[id]/route";
import { GET as exportGet } from "@/app/api/export/route";
import { DELETE as delHighlight, PATCH as patchHighlight } from "@/app/api/highlights/[id]/route";
import { POST as postHighlight } from "@/app/api/highlights/route";
import { POST as postIngest } from "@/app/api/ingest/route";
import { POST as postInteraction } from "@/app/api/interactions/route";
import { DELETE as delNote, PATCH as patchNote } from "@/app/api/notes/[id]/route";
import { GET as getNotes, POST as postNote } from "@/app/api/notes/route";
import { GET as getRecs } from "@/app/api/recommendations/route";
import { PUT as putSettings } from "@/app/api/settings/route";
import { PATCH as patchSource } from "@/app/api/sources/[id]/route";
import { PATCH as patchMe } from "@/app/api/me/route";
import { getCorpus } from "@/lib/corpus";
import { getShelf } from "@/lib/shelf";
import { params, req, signUp } from "./helpers";

let A: Awaited<ReturnType<typeof signUp>>;
let B: Awaited<ReturnType<typeof signUp>>;
let essayA: number;
let essayB: number;

beforeAll(async () => {
  A = await signUp("reader-a");
  B = await signUp("reader-b");
  const c = await getCorpus();
  essayA = c.essays[0].id;
  essayB = c.essays.find((e) => e.domain !== c.essays[0].domain)!.id;
});

describe("unauthenticated writes get 401", () => {
  it.each([
    ["interaction", () => postInteraction(req("/api/interactions", { method: "POST", body: { action: "react", essayId: 1, reaction: "sparked" } }))],
    ["highlight", () => postHighlight(req("/api/highlights", { method: "POST", body: { essayId: 1, quote: "q", startOffset: 0, endOffset: 1 } }))],
    ["note", () => postNote(req("/api/notes", { method: "POST", body: { body: "x" } }))],
    ["ingest", () => postIngest(req("/api/ingest", { method: "POST", body: { url: "https://example.com/feed" } }))],
    ["source pref", () => patchSource(req("/api/sources/1", { method: "PATCH", body: { preference: "mute" } }), params({ id: "1" }))],
    ["settings", () => putSettings(req("/api/settings", { method: "PUT", body: { window: "5" } }))],
    ["vault", () => getNotes(req("/api/notes"))],
    ["export", () => exportGet(req("/api/export"))],
  ])("%s", async (_name, call) => {
    expect((await call()).status).toBe(401);
  });

  it("but guests can read the slate and full essays", async () => {
    const recs = await getRecs(req("/api/recommendations?window=10"));
    expect(recs.status).toBe(200);
    const essay = await getEssay(req(`/api/essays/${essayA}`), params({ id: String(essayA) }));
    expect(essay.status).toBe(200);
    const body = await essay.json();
    expect(body.essay.contentHtml.length).toBeGreaterThan(1000);
    expect(body.state).toBeNull();
  });
});

describe("one reader's data never reaches another", () => {
  let noteId: number;
  let highlightId: number;

  beforeAll(async () => {
    const n = await postNote(req("/api/notes", { method: "POST", cookie: A.cookie, body: { essayId: essayA, body: "A private thought about bridges and tolerances" } }));
    expect(n.status).toBe(201);
    noteId = (await n.json()).note.id;
    const h = await postHighlight(req("/api/highlights", { method: "POST", cookie: A.cookie, body: { essayId: essayA, quote: "A private highlight", startOffset: 0, endOffset: 19 } }));
    highlightId = (await h.json()).highlight.id;
    await postInteraction(req("/api/interactions", { method: "POST", cookie: A.cookie, body: { action: "react", essayId: essayA, reaction: "sparked" } }));
    await postInteraction(req("/api/interactions", { method: "POST", cookie: A.cookie, body: { action: "bail", essayId: essayB } }));
  });

  it("cross-user edits and deletes get 403", async () => {
    expect((await patchNote(req(`/api/notes/${noteId}`, { method: "PATCH", cookie: B.cookie, body: { isPublic: true } }), params({ id: String(noteId) }))).status).toBe(403);
    expect((await delNote(req(`/api/notes/${noteId}`, { method: "DELETE", cookie: B.cookie }), params({ id: String(noteId) }))).status).toBe(403);
    expect((await patchHighlight(req(`/api/highlights/${highlightId}`, { method: "PATCH", cookie: B.cookie, body: { note: "mine now" } }), params({ id: String(highlightId) }))).status).toBe(403);
    expect((await delHighlight(req(`/api/highlights/${highlightId}`, { method: "DELETE", cookie: B.cookie }), params({ id: String(highlightId) }))).status).toBe(403);
    // and the owner can
    expect((await patchNote(req(`/api/notes/${noteId}`, { method: "PATCH", cookie: A.cookie, body: { body: "A private thought about bridges" } }), params({ id: String(noteId) }))).status).toBe(200);
  });

  it("B's vault, essay state, collisions and export contain none of A's data", async () => {
    const vault = await (await getNotes(req("/api/notes", { cookie: B.cookie }))).json();
    expect(vault.total).toBe(0);
    const essay = await (await getEssay(req(`/api/essays/${essayA}`, { cookie: B.cookie }), params({ id: String(essayA) }))).json();
    expect(essay.state).toBeNull();
    expect(essay.highlights).toHaveLength(0);
    expect(essay.notes).toHaveLength(0);
    const col = await (await getCollisions(req(`/api/essays/${essayB}/collisions`, { cookie: B.cookie }), params({ id: String(essayB) }))).json();
    expect(col.collisions).toHaveLength(0);
    const md = await (await exportGet(req("/api/export", { cookie: B.cookie }))).text();
    expect(md).not.toContain("bridges");
  });

  it("B's recommendations ignore A's taste", async () => {
    const a = await (await getRecs(req("/api/recommendations?window=any", { cookie: A.cookie }))).json();
    const b = await (await getRecs(req("/api/recommendations?window=any", { cookie: B.cookie }))).json();
    expect(a.coldStart).toBe(false);
    expect(b.coldStart).toBe(true);
    const guest = await (await getRecs(req("/api/recommendations?window=any"))).json();
    expect(b.items.map((i: { id: number }) => i.id)).toEqual(guest.items.map((i: { id: number }) => i.id));
    // A bailed essayB; it must still be recommendable to B
    expect(a.items.some((i: { id: number }) => i.id === essayB)).toBe(false);
  });

  it("A's own data is there for A", async () => {
    const vault = await (await getNotes(req("/api/notes", { cookie: A.cookie }))).json();
    expect(vault.total).toBe(2);
  });

  it("public shelf shows only what A made public", async () => {
    expect(await getShelf("reader-a")).toBeNull(); // privacy-first: no shelf until A publishes it
    const pub = await patchMe(req("/api/me", { method: "PATCH", cookie: A.cookie, body: { isPublicShelf: true } }));
    expect(pub.status).toBe(200);
    expect((await getShelf("reader-a"))!.entries).toHaveLength(0);
    const shelf = await postInteraction(req("/api/interactions", { method: "POST", cookie: A.cookie, body: { action: "shelf", essayId: essayA, isPublic: true } }));
    expect(shelf.status).toBe(200);
    expect((await getShelf("reader-a"))!.entries).toHaveLength(1);
    expect((await getShelf("reader-a"))!.entries[0].takeaways).toHaveLength(0); // note still private
    await patchNote(req(`/api/notes/${noteId}`, { method: "PATCH", cookie: A.cookie, body: { isPublic: true } }), params({ id: String(noteId) }));
    expect((await getShelf("reader-a"))!.entries[0].takeaways).toHaveLength(1);
    // A bailed essay can't be shelved
    const bad = await postInteraction(req("/api/interactions", { method: "POST", cookie: A.cookie, body: { action: "shelf", essayId: essayB, isPublic: true } }));
    expect(bad.status).toBe(409);
    expect(await getShelf("reader-b")).toBeNull();
  });
});
