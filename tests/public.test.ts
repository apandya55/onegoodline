import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/db";
import { GET as essay } from "@/app/api/essays/[id]/route";
import { GET as inbox, POST as feedback } from "@/app/api/feedback/route";
import { POST as ingest } from "@/app/api/ingest/route";
import { POST as highlight } from "@/app/api/highlights/route";
import { getCorpus } from "@/lib/corpus";
import { loadEssay } from "@/lib/essay-page";
import { licenseOf, CLASSICS_FEED } from "@/lib/license";
import { isOwner } from "@/lib/owner";
import { getSlate } from "@/lib/taste";
import { params, req, signUp } from "./helpers";

afterEach(() => vi.unstubAllEnvs());

describe("public reading", () => {
  it("checks both the feed and the destination", () => {
    const feed = "https://brooker.co.za/blog/rss.xml";
    expect(licenseOf({ feedUrl: feed, url: "https://brooker.co.za/blog/post" })?.name).toBe("CC BY 4.0");
    expect(licenseOf({ feedUrl: feed, url: "https://brooker.co.za.example.org/post" })).toBeNull();
    expect(licenseOf({ feedUrl: "manual:unknown", url: "https://brooker.co.za/blog/post" })).toBeNull();
    expect(licenseOf({ feedUrl: CLASSICS_FEED, url: "https://www.gutenberg.org/ebooks/575" })).toBeTruthy();
  });

  it("opens a Public Domain Review piece only when that piece is shared", async () => {
    const pdr = { feedUrl: "https://publicdomainreview.org/rss.xml", author: "A Writer" };
    expect(licenseOf({ ...pdr, url: "https://publicdomainreview.org/collection/talking-gloves/" })?.terms).toBeTruthy();
    expect(licenseOf({ ...pdr, url: "https://publicdomainreview.org/essay/a-book-excerpt/" })).toBeNull();
    expect(licenseOf({ ...pdr, url: "https://publicdomainreview.org/essay/shared/", saysShared: true })?.name).toBe("CC BY-SA 4.0");
    expect(licenseOf({ ...pdr, url: "https://publicdomainreview.org/essay/shared/", saysShared: true, author: null })).toBeNull();
    expect(licenseOf({ ...pdr, url: "https://publicdomainreview.org/blog/collection/" })).toBeNull();

    // The line at the end of the essay is read from the text itself, and only for this source.
    const db = getDb();
    const line = "The text of this essay is published under a CC BY-SA license, see here for details.";
    const [a, b] = await db.select({ id: schema.essays.id }).from(schema.essays).orderBy(schema.essays.id).limit(2);
    const [source] = await db.insert(schema.sources).values({ name: "The Public Domain Review", feedUrl: pdr.feedUrl, kind: "rss", domain: "culture", createdAt: 1 }).onConflictDoUpdate({ target: schema.sources.feedUrl, set: { status: "active" } }).returning();
    vi.stubEnv("FULL_TEXT", "licensed");
    await db.update(schema.essays).set({ contentText: `An essay. ${line}` }).where(eq(schema.essays.id, b.id));
    expect((await loadEssay(b.id))?.license?.terms).toBeUndefined();
    for (const [id, text] of [[a.id, `An essay. ${line}`], [b.id, "An essay. Copyright 2026 by its publisher."]] as const) {
      await db.update(schema.essays).set({ sourceId: source.id, url: `https://publicdomainreview.org/essay/${id}/`, author: "A Writer", contentText: text }).where(eq(schema.essays.id, id));
    }
    expect((await loadEssay(a.id))?.contentHtml).toBeTruthy();
    expect(await loadEssay(b.id)).toMatchObject({ full: false, contentHtml: "" });
  });

  it("keeps restricted text out of the page, JSON and today's picks", async () => {
    vi.stubEnv("FULL_TEXT", "licensed");
    const owner = await signUp("publisher");
    const reader = await signUp("visitor");
    vi.stubEnv("OWNER_USER_ID", owner.user.id);
    const { essays } = await getCorpus();
    const closed = essays.find((e) => !e.open)!;
    const open = essays.find((e) => e.open)!;
    const get = async (cookie?: string) => (await (await essay(req(`/api/essays/${closed.id}`, { cookie }), params({ id: String(closed.id) }))).json()).essay;
    for (const who of [undefined, reader]) {
      expect(await loadEssay(closed.id, who?.user.id)).toMatchObject({ full: false, contentHtml: "" });
      expect(await get(who?.cookie)).toMatchObject({ full: false, contentHtml: "" });
    }
    expect((await get(owner.cookie)).contentHtml.length).toBeGreaterThan(320);
    expect((await loadEssay(closed.id, owner.user.id))?.full).toBe(true);
    expect((await loadEssay(open.id))?.contentHtml.length).toBeGreaterThan(320);
    const picks = await getSlate({ userId: null, window: "any", readable: true });
    expect(picks.items.length).toBeGreaterThan(0);
    expect(picks.items.every((item) => !item.preview)).toBe(true);
    expect((await ingest(req("/api/ingest", { method: "POST", cookie: reader.cookie, body: { action: "sync" } }))).status).toBe(403);
    const paste = (quote: string) => highlight(req("/api/highlights", { method: "POST", cookie: reader.cookie, body: { essayId: closed.id, quote, startOffset: 0, endOffset: quote.length } }));
    expect((await paste("a".repeat(601))).status).toBe(400);
    const kept = await paste("A short line from the original.");
    expect(kept.status).toBe(201);
    expect((await kept.json()).closed.today.run.current).toBe(1);
  });

  it("never hands the feedback inbox to the next account", async () => {
    vi.stubEnv("FULL_TEXT", "licensed");
    vi.stubEnv("OWNER_USER_ID", "");
    const owner = await signUp("inboxowner");
    const viewer = await signUp("inboxreader");
    expect(await isOwner(owner.user.id)).toBe(false);
    vi.stubEnv("OWNER_USER_ID", owner.user.id);
    const message = "I would like a shorter essay.";
    expect((await feedback(req("/api/feedback", { method: "POST", body: { body: message } }))).status).toBe(201);
    const read = (cookie?: string) => inbox(req("/api/feedback", { cookie }));
    expect((await read()).status).toBe(401);
    expect((await read(viewer.cookie)).status).toBe(403);
    expect((await (await read(owner.cookie)).json()).feedback[0]).toMatchObject({ body: message, handle: null });
    await getDb().delete(schema.user).where(eq(schema.user.id, owner.user.id));
    expect((await read(viewer.cookie)).status).toBe(403);
  });
});
