import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as briefGet } from "@/app/api/briefs/[id]/route";
import { POST as briefPost } from "@/app/api/briefs/route";
import { GET as historyGet, POST as historyPost } from "@/app/api/history/route";
import { POST as postInteraction } from "@/app/api/interactions/route";
import { GET as lookbackGet, POST as lookbackPost } from "@/app/api/lookback/route";
import { POST as postNote } from "@/app/api/notes/route";
import { PATCH as patchMe } from "@/app/api/me/route";
import { getDb, schema } from "@/db";
import type { Brief } from "@/db/schema";
import { getCorpus } from "@/lib/corpus";
import type { History } from "@/lib/history";
import type { LookbackAnswer, LookbackItem } from "@/lib/lookback";
import { getShelf } from "@/lib/shelf";
import { params, req, signUp } from "./helpers";

const parse = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", async (orig) => {
  const real = await orig<typeof import("@anthropic-ai/sdk")>();
  class Fake {
    static APIError = real.default.APIError;
    messages = { parse };
  }
  return { ...real, default: Fake };
});
const DAY = 86_400_000;
let ada: Awaited<ReturnType<typeof signUp>>;
let ben: Awaited<ReturnType<typeof signUp>>;
let essays: number[];
beforeAll(async () => {
  ada = await signUp("ada");
  ben = await signUp("ben");
  essays = (await getCorpus()).essays.slice(0, 4).map((e) => e.id);
});
afterEach(() => vi.unstubAllGlobals());

const act = (body: object, cookie = ada.cookie) => postInteraction(req("/api/interactions", { method: "POST", body, cookie }));

describe("history", () => {
  it("lists what a reader opened, with how it ended, and nobody else's", async () => {
    const [opened, finished, dropped, half] = essays;
    for (const id of essays) await act({ action: "open", essayId: id });
    await act({ action: "react", essayId: finished, reaction: "sparked" });
    await act({ action: "bail", essayId: dropped, window: "any" });
    await act({ action: "progress", essayId: half, activeSecondsDelta: 10, maxScroll: 0.5, anchorBlock: 2, anchorOffset: 0 });
    const h = (await (await historyGet(req("/api/history", { cookie: ada.cookie }))).json()) as History;
    const status = (id: number) => h.items.find((i) => i.id === id)?.status;
    expect(h.items).toHaveLength(4);
    expect([status(opened), status(finished), status(dropped), status(half)]).toEqual(["opened", "finished", "dropped", "reading"]);
    expect(h.week).toMatchObject({ opened: 4, finished: 1 });
    expect(((await (await historyGet(req("/api/history", { cookie: ben.cookie }))).json()) as History).items).toEqual([]);
  });

  it("works for guests from their own browser's log", async () => {
    const guest = [{ essayId: essays[0], reaction: "worth", bailed: false, maxScroll: 1, saved: false, at: Date.now() }];
    const h = (await (await historyPost(req("/api/history", { method: "POST", body: { guest } }))).json()) as History;
    expect(h.items.map((i) => [i.id, i.status])).toEqual([[essays[0], "finished"]]);
  });
});

describe("shelf preview", () => {
  it("the owner can see their own shelf before publishing; nobody else can", async () => {
    expect(await getShelf("ada")).toBeNull();
    expect(await getShelf("ada", ben.user.id)).toBeNull();
    expect(await getShelf("ada", ada.user.id)).toMatchObject({ handle: "ada", published: false });
    await patchMe(req("/api/me", { method: "PATCH", body: { isPublicShelf: true }, cookie: ada.cookie }));
    expect(await getShelf("ada")).toMatchObject({ published: true });
  });
});

describe("ideas coming back", () => {
  const due = async (cookie: string) => ((await (await lookbackGet(req("/api/lookback", { cookie }))).json()) as { item: LookbackItem | null }).item;
  const answer = (item: LookbackItem, a: LookbackAnswer, cookie: string) => lookbackPost(req("/api/lookback", { method: "POST", body: { kind: item.kind, id: item.id, answer: a }, cookie }));

  it("shows a note after a day, waits longer each time they still have it, and stops when dropped", async () => {
    const { note } = await (await postNote(req("/api/notes", { method: "POST", body: { body: "Rules outlive their reasons." }, cookie: ada.cookie }))).json();
    expect(await due(ada.cookie)).toBeNull(); // written just now
    const t = schema.notes;
    await getDb().update(t).set({ createdAt: Date.now() - 2 * DAY }).where(eq(t.id, note.id));
    const item = (await due(ada.cookie))!;
    expect(item).toMatchObject({ kind: "note", id: note.id, daysAgo: 2 });
    expect(await due(ben.cookie)).toBeNull();
    expect((await answer(item, "drop", ben.cookie)).status).toBe(404);

    await answer(item, "had", ada.cookie);
    expect(await due(ada.cookie)).toBeNull();
    const [row] = await getDb().select().from(t).where(eq(t.id, note.id));
    expect(Math.round((row.resurfaceAt! - Date.now()) / DAY)).toBe(3);

    // Losing it starts the waits over, from tomorrow.
    await getDb().update(t).set({ resurfaceAt: Date.now() - 1 }).where(eq(t.id, note.id));
    await answer((await due(ada.cookie))!, "lost", ada.cookie);
    const [again] = await getDb().select().from(t).where(eq(t.id, note.id));
    expect(Math.round((again.resurfaceAt! - Date.now()) / DAY)).toBe(1);
    expect(again.resurfaceStep).toBe(0);

    await getDb().update(t).set({ resurfaceAt: Date.now() - 1 }).where(eq(t.id, note.id));
    await answer((await due(ada.cookie))!, "drop", ada.cookie);
    expect(await due(ada.cookie)).toBeNull();
    expect(await getDb().select().from(t).where(eq(t.id, note.id))).toHaveLength(1); // still in their notes
  });
});

describe("book briefs", () => {
  const content = { confidence: "high", oneLine: "One.", argument: "Because.", ideas: [], forYou: [], critics: "Some.", readInstead: "Part two.", questions: [] };
  const ask = (cookie?: string) => briefPost(req("/api/briefs", { method: "POST", body: { bookKey: "/works/OL1W", goal: "Plan better" }, cookie }));
  const catalogue = (docs: object[]) => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ docs })));
  const book = { key: "/works/OL1W", title: "A Real Book", author_name: ["An Author"], first_publish_year: 1999 };
  const settled = async (id: number) => {
    const read = async () => ((await (await briefGet(req(`/api/briefs/${id}`, { cookie: ada.cookie }), params({ id: String(id) }))).json()) as { brief: Brief }).brief;
    await vi.waitFor(async () => expect((await read()).status).not.toBe("writing"));
    return read();
  };

  it("needs an account and a book that exists", async () => {
    catalogue([]);
    expect((await ask()).status).toBe(401);
    expect((await ask(ada.cookie)).status).toBe(404);
    expect(parse).not.toHaveBeenCalled();
  });

  it("writes a brief for the reader's goal, keeps it private, and caps the day without counting failures", async () => {
    catalogue([book]);
    parse.mockResolvedValueOnce({ stop_reason: "refusal", parsed_output: null, model: "m" });
    const failed = (await (await ask(ada.cookie)).json()) as { brief: Brief };
    expect((await settled(failed.brief.id)).status).toBe("failed");

    // Output that broke the schema is never shown, even if it parsed.
    parse.mockResolvedValueOnce({ stop_reason: "schema_enforcement_failed", parsed_output: content, model: "m" });
    const broken = (await (await ask(ada.cookie)).json()) as { brief: Brief };
    expect((await settled(broken.brief.id)).status).toBe("failed");

    parse.mockResolvedValue({ stop_reason: "end_turn", parsed_output: content, model: "claude-test" });
    const res = await ask(ada.cookie);
    expect(res.status).toBe(202);
    const { brief } = (await res.json()) as { brief: Brief };
    expect(await settled(brief.id)).toMatchObject({ status: "ready", title: "A Real Book", model: "claude-test", content: { oneLine: "One." } });
    expect(JSON.stringify(parse.mock.lastCall)).toContain("Plan better");
    expect(JSON.stringify(parse.mock.lastCall)).not.toContain("ada"); // nothing about the reader is sent
    expect((await briefGet(req(`/api/briefs/${brief.id}`, { cookie: ben.cookie }), params({ id: String(brief.id) }))).status).toBe(404);

    const note = (cookie: string) => postNote(req("/api/notes", { method: "POST", body: { body: "Keep this", briefId: brief.id }, cookie }));
    expect((await note(ben.cookie)).status).toBe(404);
    expect((await note(ada.cookie)).status).toBe(201);

    expect((await ask(ada.cookie)).status).toBe(202);
    expect((await ask(ada.cookie)).status).toBe(429);
  });
});
