import crypto from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";
import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateRequestDetails, generateVAPIDKeys } from "web-push";
import { DELETE as deleteHighlight } from "@/app/api/highlights/[id]/route";
import { POST as postHighlight } from "@/app/api/highlights/route";
import { GET as lineGet } from "@/app/api/line/route";
import { POST as postNote } from "@/app/api/notes/route";
import { DELETE as pushDelete, POST as pushPost } from "@/app/api/push/route";
import { POST as pushTest } from "@/app/api/push/test/route";
import { PUT as putSettings } from "@/app/api/settings/route";
import { GET as todayGet } from "@/app/api/today/route";
import { DELETE as widgetDelete, GET as widgetGet } from "@/app/api/widget/route";
import { POST as widgetScriptPost } from "@/app/api/widget/script/route";
import { getDb, schema } from "@/db";
import { cloze, shorten } from "@/lib/cloze";
import { getCorpus } from "@/lib/corpus";
import { COVER_INKS, lineSegments, ruling } from "@/lib/cover";
import type { Month, Today, Touch } from "@/lib/day";
import { localClock, nudgeDue, nudgeEveryone, nudgeReader, type NudgeState } from "@/lib/nudges";
import { cleanByline } from "@/lib/ingest/text";
import { isPushService, sender } from "@/lib/push";
import { NUDGE_DEFAULTS, updateSettings } from "@/lib/settings";
import { sentencesIn } from "@/lib/sentences";
import { addDays, readerDay, runOf } from "@/lib/streak";
import { params, req, signUp } from "./helpers";

const send = vi.hoisted(() => vi.fn());
// Only the last step is replaced: everything else, including the names it exports, is the real library.
vi.mock("web-push", async (orig) => ({ ...(await orig<object>()), sendNotification: send }));

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));

describe("days and runs", () => {
  it("ends the day at 3 in the morning on the reader's clock", () => {
    const at = Date.UTC(2026, 2, 10, 6, 30); // 02:30 in New York, still the 9th for someone up late
    expect(readerDay(at, "America/New_York")).toBe("2026-03-09");
    expect(readerDay(at + 3_600_000, "America/New_York")).toBe("2026-03-10");
    expect(readerDay(at, "Asia/Tokyo")).toBe("2026-03-10");
    expect(readerDay(at, null)).toBe("2026-03-10");
  });

  it("counts kept days and never counts today as missed", () => {
    expect(runOf(days("2026-03-01", 3), "2026-03-04")).toMatchObject({ current: 3, longest: 3, rest: 0, nextRestIn: 4 });
    expect(runOf([], "2026-03-04")).toMatchObject({ current: 0, longest: 0 });
  });

  it("breaks without a rest day in hand, and is held by one that was earned", () => {
    expect(runOf([...days("2026-03-01", 3), "2026-03-05"], "2026-03-05")).toMatchObject({ current: 1, longest: 3 });
    const held = runOf([...days("2026-03-01", 7), "2026-03-09"], "2026-03-09");
    expect(held).toMatchObject({ current: 8, longest: 8, rest: 0 });
    expect([...held.rested]).toEqual(["2026-03-08"]);
  });

  it("holds two rest days at most, so a third missed day ends the run", () => {
    const month = days("2026-03-01", 28);
    expect(runOf(month, "2026-03-28")).toMatchObject({ rest: 2, nextRestIn: null });
    expect(runOf(month, "2026-03-31").current).toBe(28);
    expect(runOf(month, "2026-04-01").current).toBe(0);
  });
});

describe("recall", () => {
  it("hides telling words from inside the line, and gives the line back whole", () => {
    const line = "A culture is no better than its woods, and nobody plants them for themselves.";
    const c = cloze(line)!;
    expect(c.before + c.hidden + c.after).toBe(line);
    expect(c.before.length).toBeGreaterThan(0);
    expect(c.hidden.split(" ").length).toBeLessThanOrEqual(2);
    expect(["better", "than", "themselves", "nobody"]).not.toContain(c.hidden);
  });
  it("leaves short lines alone and trims long ones at a sentence", () => {
    expect(cloze("Too short to ask.")).toBeNull();
    const long = `${"The first sentence says one thing clearly enough. ".repeat(8)}`;
    expect(shorten(long).length).toBeLessThanOrEqual(280);
    expect(shorten(long).endsWith(".")).toBe(true);
  });
});

describe("choosing a sentence", () => {
  it("carries on past an exclamation in the middle of a sentence", () => {
    const text = "Rudely puffed the winds; and, lo! in a moment night returned. The cit groped along.";
    expect(sentencesIn(text).map((s) => text.slice(s.start, s.end))).toEqual(["Rudely puffed the winds; and, lo! in a moment night returned.", "The cit groped along."]);
  });

  it("reads line breaks in the page's HTML as spaces, not as the end of a sentence", () => {
    const text = "  We expected two kinds, promising\nand unpromising. But we soon saw\r\nwe needed a third.\n";
    expect(sentencesIn(text).map((s) => text.slice(s.start, s.end))).toEqual(["We expected two kinds, promising\nand unpromising.", "But we soon saw\r\nwe needed a third."]);
  });
});

describe("bylines", () => {
  it("never print an author's email address", () => {
    expect(cleanByline("someone@example.com (Ada Writer)")).toBe("Ada Writer");
    expect(cleanByline("someone@example.com")).toBeNull();
    expect(cleanByline("By Ada Writer")).toBe("Ada Writer");
  });
});

describe("covers", () => {
  it("every line enters and leaves level, stays on the cover, and never crosses its neighbour", async () => {
    const { essays } = await getCorpus();
    const rules = ruling(15);
    expect(rules.filter((r) => r.bright)).toMatchObject([{ at: 0.5 }]);
    for (const e of essays) {
      expect(e.shape).toHaveLength(8);
      const turns = rules.map((r) => {
        const { start, segments } = lineSegments(e.shape, { width: 100, height: 60 }, r.at, r.swing);
        expect(start).toEqual([0, r.at * 60]);
        expect(segments.at(-1)![2]).toEqual([100, r.at * 60]);
        return segments.map(([, , p]) => p[1]);
      });
      for (const y of turns[7]) expect(Math.abs(y - 30)).toBeLessThan(28);
      for (let k = 1; k < turns.length; k++) turns[k].forEach((y, i) => expect(y).toBeGreaterThan(turns[k - 1][i]));
    }
    expect(new Set(essays.map((e) => e.shape.join())).size).toBeGreaterThan(essays.length * 0.95);
  });

  it("sets type that is easy to read on every ground", () => {
    const light = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const [field, { ground, on }] of Object.entries(COVER_INKS)) {
      const [hi, lo] = [light(ground), light(on)].sort((a, b) => b - a);
      expect((hi + 0.05) / (lo + 0.05), field).toBeGreaterThanOrEqual(7);
    }
  });
});

const base: NudgeState = { now: Date.UTC(2026, 2, 11, 12), minutes: 8 * 60 + 15, weekday: 3, dayKept: false, weekKept: 3, sentToday: new Set(), ignored: 0, lastSentAt: null };

describe("which nudge is due", () => {
  const at = (h: number, m = 0) => h * 60 + m;
  it("sends one in the morning and one in the evening, inside their two hours", () => {
    expect(nudgeDue(NUDGE_DEFAULTS, base)).toBe("morning");
    expect(nudgeDue(NUDGE_DEFAULTS, { ...base, minutes: at(8, 9) })).toBeNull();
    expect(nudgeDue(NUDGE_DEFAULTS, { ...base, minutes: at(10, 10) })).toBeNull();
    expect(nudgeDue(NUDGE_DEFAULTS, { ...base, sentToday: new Set(["morning"]) })).toBeNull();
    expect(nudgeDue(NUDGE_DEFAULTS, { ...base, minutes: at(20, 45), sentToday: new Set(["morning"]) })).toBe("evening");
  });
  it("says nothing once the day is done, and nothing they switched off", () => {
    expect(nudgeDue(NUDGE_DEFAULTS, { ...base, dayKept: true })).toBeNull();
    expect(nudgeDue(NUDGE_DEFAULTS, { ...base, minutes: at(21), dayKept: true })).toBeNull();
    expect(nudgeDue({ ...NUDGE_DEFAULTS, morning: null }, base)).toBeNull();
    expect(nudgeDue({ ...NUDGE_DEFAULTS, evening: null }, { ...base, minutes: at(21) })).toBeNull();
  });
  it("looks back on Sunday when there is something to look back on", () => {
    expect(nudgeDue(NUDGE_DEFAULTS, { ...base, weekday: 0 })).toBe("sunday");
    expect(nudgeDue(NUDGE_DEFAULTS, { ...base, weekday: 0, weekKept: 0 })).toBe("morning");
    expect(nudgeDue({ ...NUDGE_DEFAULTS, sunday: false }, { ...base, weekday: 0 })).toBe("morning");
  });
  it("drops to one a week after three are ignored", () => {
    const quiet = { ...base, ignored: 3, lastSentAt: base.now - 86_400_000 };
    expect(nudgeDue(NUDGE_DEFAULTS, quiet)).toBeNull();
    expect(nudgeDue(NUDGE_DEFAULTS, { ...quiet, lastSentAt: base.now - 7 * 86_400_000 })).toBe("morning");
    expect(nudgeDue(NUDGE_DEFAULTS, { ...quiet, minutes: at(21), lastSentAt: base.now - 7 * 86_400_000 })).toBeNull();
  });
  it("reads the reader's own clock", () => {
    expect(localClock(Date.UTC(2026, 2, 15, 1, 5), "America/New_York")).toEqual({ minutes: 21 * 60 + 5, weekday: 6 });
    expect(localClock(Date.UTC(2026, 2, 15, 0, 5), null)).toEqual({ minutes: 5, weekday: 0 });
  });
});

describe("push addresses", () => {
  it("only accepts the browsers' own push services", () => {
    for (const ok of ["https://web.push.apple.com/abc", "https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/abc", "https://db5p.notify.windows.com/w/?token=abc"]) expect(isPushService(ok), ok).toBe(true);
    for (const bad of ["http://web.push.apple.com/abc", "https://169.254.169.254/latest", "https://localhost/x", "https://push.apple.com.evil.example/x", "https://evilpush.apple.com.example/x", "https://notpush.apple.com/x", "https://web.push.apple.com:8443/x", "https://a@fcm.googleapis.com/x", "nonsense"]) expect(isPushService(bad), bad).toBe(false);
  });
});

describe("a push request", () => {
  it("is one the real library will sign and encrypt, on a public site or a local copy", () => {
    const phone = crypto.createECDH("prime256v1");
    phone.generateKeys();
    const sub = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: phone.getPublicKey("base64url"), auth: crypto.randomBytes(16).toString("base64url") } };
    for (const site of ["https://onegoodline.example", "http://localhost:3000"]) {
      const { headers } = generateRequestDetails(sub, JSON.stringify({ title: "Hello" }), { vapidDetails: { ...sender(site), ...generateVAPIDKeys() }, TTL: 60 });
      expect(headers.Authorization).toMatch(/^vapid t=/);
    }
  });
});

/** Runs the real public/sw.js with stand-ins for the browser around it. */
function phone(openPages: Array<{ url: string }> = []) {
  const on: Record<string, (e: unknown) => void> = {};
  const shown: Array<[string, { body: string; tag: string; data: { url: string } }]> = [];
  const opened: string[] = [];
  const pages = openPages.map((p) => ({ ...p, focus: async () => undefined, navigate: async (url: string) => void opened.push(url) }));
  const self = {
    addEventListener: (type: string, fn: (e: unknown) => void) => void (on[type] = fn),
    location: { origin: "https://onegoodline.example" },
    navigator: {},
    registration: { showNotification: async (...a: (typeof shown)[number]) => void shown.push(a) },
    clients: { matchAll: async () => pages, openWindow: async (url: string) => void opened.push(url) },
  };
  vm.runInNewContext(fs.readFileSync("public/sw.js", "utf8"), { self, URL, Promise });
  const fire = async (type: string, e: object) => {
    const waits: unknown[] = [];
    on[type]({ ...e, waitUntil: (p: unknown) => waits.push(p) });
    await Promise.all(waits);
  };
  return { fire, shown, opened };
}

describe("on the phone", () => {
  const push = (text: string) => ({ data: { json: () => JSON.parse(text) as unknown } });

  it("shows what the server sent", async () => {
    const p = phone();
    await p.fire("push", push(JSON.stringify({ title: "Today is still open", body: "Five minutes will do", url: "/essays/1?w=5", tag: "onegoodline-day" })));
    expect(p.shown).toHaveLength(1);
    expect(p.shown[0]).toMatchObject(["Today is still open", { body: "Five minutes will do", tag: "onegoodline-day", data: { url: "/essays/1?w=5" } }]);
  });

  it("still shows something when a push is garbled or empty, or iOS would stop delivering them", async () => {
    for (const e of [push("not json"), { data: null }]) {
      const p = phone();
      await p.fire("push", e);
      expect(p.shown).toHaveLength(1);
      expect(p.shown[0]).toMatchObject(["One Good Line", { data: { url: "/" } }]);
    }
  });

  it("opens the essay when tapped, and never another site", async () => {
    const tap = (url: string) => ({ notification: { close: () => undefined, data: { url } } });
    const p = phone();
    await p.fire("notificationclick", tap("/essays/1?w=5"));
    expect(p.opened).toEqual(["https://onegoodline.example/essays/1?w=5"]);
    await p.fire("notificationclick", tap("https://elsewhere.example/"));
    expect(p.opened).toHaveLength(1);
    const open = phone([{ url: "https://onegoodline.example/library" }]);
    await open.fire("notificationclick", tap("/essays/2"));
    expect(open.opened).toEqual(["https://onegoodline.example/essays/2"]);
  });
});

/* ── through the routes ── */

let ada: Awaited<ReturnType<typeof signUp>>;
let ben: Awaited<ReturnType<typeof signUp>>;
let ids: number[];
beforeAll(async () => {
  ada = await signUp("line-ada");
  ben = await signUp("line-ben");
  ids = (await getCorpus()).essays.slice(0, 6).map((e) => e.id);
});
beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({ statusCode: 201 });
});

type Closed = { today: Today; touch: Touch | null } | null;
const keep = async (quote: string, essayId: number, cookie = ada.cookie) => {
  const res = await postHighlight(req("/api/highlights", { method: "POST", cookie, body: { essayId, quote, startOffset: 0, endOffset: quote.length } }));
  expect(res.status).toBe(201);
  return (await res.json()) as { highlight: { id: number }; closed: Closed };
};
const today = async (cookie?: string) => ((await (await todayGet(req("/api/today", { cookie }))).json()) as { today: Today }).today;

describe("closing a day", () => {
  it("the first line closes it, later ones don't, and other readers are untouched", async () => {
    expect((await today(ada.cookie)).week.at(-1)!.state).toBe("open");
    const first = await keep("Cities grow because strangers can trust each other there.", ids[0]);
    expect(first.closed!.today).toMatchObject({ run: { current: 1 }, kept: 1, line: { text: "Cities grow because strangers can trust each other there." } });
    expect(first.closed!.today.week.at(-1)).toMatchObject({ state: "kept", essay: { id: ids[0] } });
    expect((await keep("A second line on the same day.", ids[1])).closed).toBeNull();
    expect(await today(ada.cookie)).toMatchObject({ kept: 2, line: { essay: { id: ids[0] } } });
    expect((await today(ben.cookie)).week.at(-1)!.state).toBe("open");
    expect(await today()).toBeNull();
  });

  it("deleting that line opens today again; deleting an old one leaves the past alone", async () => {
    const d = schema.days;
    const [row] = await getDb().select().from(d).where(eq(d.userId, ada.user.id));
    const yesterday = addDays(row.day, -1);
    const [old] = await getDb().select().from(schema.highlights).where(and(eq(schema.highlights.userId, ada.user.id), eq(schema.highlights.essayId, ids[1])));
    await getDb().insert(d).values({ userId: ada.user.id, day: yesterday, essayId: ids[1], highlightId: old.id, createdAt: 1 });
    expect((await today(ada.cookie)).run.current).toBe(2);

    await deleteHighlight(req(`/api/highlights/${old.id}`, { method: "DELETE", cookie: ada.cookie }), params({ id: String(old.id) }));
    await deleteHighlight(req(`/api/highlights/${row.highlightId}`, { method: "DELETE", cookie: ada.cookie }), params({ id: String(row.highlightId) }));
    const now = await today(ada.cookie);
    expect(now.week.at(-1)!.state).toBe("open");
    expect(now.week.at(-2)!.state).toBe("kept");
    expect(now.run.current).toBe(1);
  });

  it("a thought written at the end of an essay counts; a loose note doesn't", async () => {
    const note = async (body: object) => (await (await postNote(req("/api/notes", { method: "POST", cookie: ben.cookie, body }))).json()) as { closed: Closed };
    expect((await note({ body: "A loose thought about nothing I read." })).closed).toBeNull();
    expect((await note({ body: "Trust is the real infrastructure.", essayId: ids[2] })).closed!.today.line!.text).toBe("Trust is the real infrastructure.");
  });

  it("shows the older line it runs into", async () => {
    await getDb().delete(schema.days).where(eq(schema.days.userId, ada.user.id));
    await keep("Trust between strangers is what lets a city grow.", ids[3]);
    await getDb().delete(schema.days).where(eq(schema.days.userId, ada.user.id));
    const { closed } = await keep("A city can only grow when strangers trust each other.", ids[4]);
    expect(closed!.touch).toMatchObject({ text: "Trust between strangers is what lets a city grow.", essay: { id: ids[3] } });
  });

  it("gives a month with every day in it, only to its reader", async () => {
    expect((await lineGet(req("/api/line"))).status).toBe(401);
    expect((await lineGet(req("/api/line?month=2026-13", { cookie: ada.cookie }))).status).toBe(400);
    const m = (await (await lineGet(req("/api/line", { cookie: ada.cookie }))).json()) as Month;
    expect(m.cells.length).toBeGreaterThanOrEqual(28);
    expect(m.cells[0].day).toBe(`${m.month}-01`);
    expect(m.lines.map((l) => l.text)).toEqual(["A city can only grow when strangers trust each other."]);
    const b = (await (await lineGet(req("/api/line", { cookie: ben.cookie }))).json()) as Month;
    expect(JSON.stringify(b)).not.toContain("strangers");
  });
});

describe("nudges, sent", () => {
  const endpoint = "https://web.push.apple.com/device-1";
  const sub = (cookie?: string, e = endpoint) => pushPost(req("/api/push", { method: "POST", cookie, body: { endpoint: e, keys: { p256dh: "key", auth: "auth" } } }));
  // A Wednesday, 08:15 in UTC.
  const morning = Date.UTC(2030, 2, 13, 8, 15);
  const settle = () => updateSettings(ben.user.id, { tz: "UTC", seenAt: morning - 3_600_000 });
  const nudged = () => getDb().select().from(schema.nudges).where(eq(schema.nudges.userId, ben.user.id));

  it("needs an account and a real push service", async () => {
    expect((await sub()).status).toBe(401);
    expect((await sub(ben.cookie, "https://internal.example/hook")).status).toBe(400);
    expect((await sub(ben.cookie)).status).toBe(201);
    expect((await sub(ben.cookie)).status).toBe(201); // turning it on twice is one device
    expect(await getDb().select().from(schema.pushSubscriptions)).toHaveLength(1);
  });

  it("sends the morning one once, however often the clock ticks", async () => {
    await settle();
    await Promise.all([nudgeReader(ben.user.id, morning), nudgeReader(ben.user.id, morning)]);
    await nudgeEveryone(morning + 60_000);
    expect(send).toHaveBeenCalledTimes(1);
    const message = JSON.parse(send.mock.calls[0][1]);
    expect(message.title).toMatch(/, \d+ min$/);
    expect(message.url).toMatch(/^\/essays\/\d+/);
    expect(await nudged()).toHaveLength(1);
  });

  it("the evening one quotes something they kept", async () => {
    await settle();
    await getDb().update(schema.notes).set({ createdAt: Date.now() - 5 * 86_400_000 }).where(eq(schema.notes.userId, ben.user.id));
    expect(await nudgeReader(ben.user.id, morning + 12.5 * 3_600_000)).toBe("evening");
    expect(JSON.parse(send.mock.calls[0][1]).body).toMatch(/You kept this 5 days ago: “.+”/);
  });

  it("goes quiet when three are ignored, and starts again once they are back", async () => {
    await updateSettings(ben.user.id, { tz: "UTC", seenAt: morning - 86_400_000 });
    await getDb().insert(schema.nudges).values({ userId: ben.user.id, day: "2030-03-12", kind: "evening", sentAt: morning - 43_000_000 });
    expect(await nudgeReader(ben.user.id, morning + 86_400_000)).toBeNull();
    await updateSettings(ben.user.id, { seenAt: morning + 80_000_000 });
    expect(await nudgeReader(ben.user.id, morning + 86_400_000)).toBe("morning");
  });

  it("respects switches, forgets dead devices and stops when turned off", async () => {
    const put = await putSettings(req("/api/settings", { method: "PUT", cookie: ben.cookie, body: { nudges: { morning: null, evening: null, sunday: false } } }));
    expect(put.status).toBe(200);
    expect(await nudgeReader(ben.user.id, morning + 7 * 86_400_000)).toBeNull();
    expect((await putSettings(req("/api/settings", { method: "PUT", cookie: ben.cookie, body: { nudges: { morning: "25:00", evening: null, sunday: false } } }))).status).toBe(400);

    send.mockRejectedValueOnce(Object.assign(new Error("gone"), { statusCode: 410 }));
    expect(await (await pushTest(req("/api/push/test", { method: "POST", cookie: ben.cookie }))).json()).toEqual({ sent: 0 });
    expect(await getDb().select().from(schema.pushSubscriptions)).toHaveLength(0);

    await sub(ben.cookie);
    await pushDelete(req("/api/push", { method: "DELETE", cookie: ada.cookie, body: { endpoint } })); // not hers to remove
    expect(await getDb().select().from(schema.pushSubscriptions)).toHaveLength(1);
    await pushDelete(req("/api/push", { method: "DELETE", cookie: ben.cookie, body: { endpoint } }));
    expect(await getDb().select().from(schema.pushSubscriptions)).toHaveLength(0);
  });
});

describe("the phone widget", () => {
  const read = (key?: string) => widgetGet(new Request("http://localhost:3000/api/widget", { headers: key ? { authorization: `Bearer ${key}` } : {} }));
  const make = async (cookie: string) => ((await (await widgetScriptPost(req("/api/widget/script", { method: "POST", cookie }))).json()) as { script: string }).script;
  const keyIn = (script: string) => /const KEY = "([^"]+)"/.exec(script)![1];

  it("reads one reader's day with its own key, and nothing without it", async () => {
    expect((await read()).status).toBe(401);
    expect((await read("wrong")).status).toBe(401);
    expect((await widgetScriptPost(req("/api/widget/script", { method: "POST" }))).status).toBe(401);
    const key = keyIn(await make(ada.cookie));
    const data = await (await read(key)).json();
    expect(data).toMatchObject({ run: 1, done: true, line: "A city can only grow when strangers trust each other." });
    expect(data.week).toHaveLength(7);
    const [row] = await getDb().select().from(schema.widgetKeys);
    expect(JSON.stringify(row)).not.toContain(key); // only its hash is stored

    const fresh = keyIn(await make(ada.cookie));
    expect((await read(key)).status).toBe(401); // a new key retires the old one
    expect((await read(fresh)).status).toBe(200);
    await widgetDelete(req("/api/widget", { method: "DELETE", cookie: ada.cookie }));
    expect((await read(fresh)).status).toBe(401);
  });

  it("the script draws every size, with and without a connection", async () => {
    const script = await make(ada.cookie);
    const data = await (await read(keyIn(script))).json();
    for (const family of ["accessoryRectangular", "accessoryCircular", "accessoryInline", "small", "medium", "large"]) {
      for (const answer of [data, { ...data, done: false, line: null }, null]) {
        const texts: string[] = [];
        const curves: number[] = [];
        const thing: object = new Proxy(function () {}, { get: (_, k) => (k === "size" ? undefined : k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : k === "addText" ? (t: string) => (expect(typeof t).toBe("string"), texts.push(t), thing) : thing), apply: () => thing, construct: () => thing, set: () => true });
        class Point { constructor(public x: number, public y: number) { expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true); } }
        class Path { move() {} addLine() {} addCurve(end: Point, a: Point, b: Point) { expect([end, a, b].every((p) => p instanceof Point)).toBe(true); curves.push(end.x); } }
        const FakeRequest = class { response = { statusCode: 200 }; headers: Record<string, string> = {}; constructor(url: string) { expect(url).toBe("http://localhost:3000/api/widget"); } async loadJSON() { expect(this.headers.Authorization).toMatch(/^Bearer .{20,}/); if (!answer) throw new Error("offline"); return answer; } };
        const fm = { local: () => ({ joinPath: () => "f", cacheDirectory: () => "d", writeString() {}, fileExists: () => false }) };
        const done = vi.fn();
        const run = new (Object.getPrototypeOf(async function () {}).constructor)("Request", "FileManager", "Path", "Point", "Size", "Rect", "Color", "Font", "DrawContext", "ListWidget", "config", "Script", script);
        await run(FakeRequest, fm, Path, Point, thing, thing, thing, thing, thing, thing, { widgetFamily: family, runsInWidget: true }, { setWidget: done, complete() {} });
        expect(done).toHaveBeenCalledTimes(1);
        expect(texts.length).toBeGreaterThan(0);
        expect(texts.join(" ")).not.toMatch(/undefined|null|NaN/);
        if (answer && (family === "medium" || family === "accessoryRectangular")) expect(curves.length).toBeGreaterThan(0);
      }
    }
  });
});
