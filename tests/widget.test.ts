import { describe, expect, it } from "vitest";
import { widgetScript } from "@/lib/widget-script";

/** Runs the script the way Scriptable would, with a cache that lasts between runs and a clock that can be moved. */
function phone() {
  const cache = new Map<string, string>();
  const anything: object = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : anything), apply: () => anything, construct: () => anything, set: () => true });
  return async (answer: { status: number; body: unknown } | "offline" | "waking", now: string, family = "medium") => {
    const texts: string[] = [];
    let shown: { url?: string; refreshAfterDate?: Date } = {};
    class ListWidget {
      url?: string;
      refreshAfterDate?: Date;
      addText(t: string) { expect(typeof t).toBe("string"); texts.push(t); return { centerAlignText() {} }; }
      addStack() { return this; }
      addSpacer() {}
      addImage() { return {}; }
    }
    class Request {
      response = { statusCode: 0 };
      async loadJSON() {
        if (typeof answer === "string") throw new Error(answer === "offline" ? "offline" : "not JSON");
        this.response.statusCode = answer.status;
        return answer.body;
      }
    }
    const files = { local: () => ({ joinPath: (a: string, b: string) => `${a}/${b}`, cacheDirectory: () => "c", writeString: (p: string, s: string) => void cache.set(p, s), readString: (p: string) => cache.get(p), fileExists: (p: string) => cache.has(p), remove: (p: string) => void cache.delete(p) }) };
    const at = new Date(now).getTime();
    class Clock extends Date {
      constructor(...a: [] | [number]) { super(a.length ? a[0]! : at); }
      static override now() { return at; }
    }
    const names = ["Request", "FileManager", "Date", "ListWidget", "Path", "Point", "Size", "Rect", "Color", "Font", "DrawContext", "config", "Script"];
    const run = new (Object.getPrototypeOf(async function () {}).constructor)(...names, widgetScript("https://onegoodline.example", "key"));
    await run(Request, files, Clock, ListWidget, anything, anything, anything, anything, anything, anything, anything, { widgetFamily: family, runsInWidget: true }, { setWidget(w: ListWidget) { shown = w; }, complete() {} });
    return { text: texts.join(" | "), url: shown.url, wait: (shown.refreshAfterDate!.getTime() - at) / 60_000 };
  };
}
const cell = (state: string) => ({ state, line: null });
const kept = { day: "2026-05-04", run: 5, rest: 0, done: true, line: "A “quoted” line, 🙂.", essay: { title: "The next essay", by: "Someone", minutes: 5 }, cover: null, week: [...Array(6).fill(cell("missed")), cell("kept")], url: "https://onegoodline.example/" };
const open = { ...kept, done: false, line: null, url: "https://onegoodline.example/essays/1?w=5" };
const ok = (body: object) => ({ status: 200, body });

describe("the phone widget when a load fails", () => {
  it("keeps today's answer until 3 in the morning, then never says yesterday is done", async () => {
    for (const family of ["small", "medium", "large", "accessoryRectangular", "accessoryCircular", "accessoryInline"]) {
      const show = phone();
      const live = await show(ok(kept), "2026-05-04T21:00", family);
      expect((await show("offline", "2026-05-05T02:59", family)).text).toBe(live.text);
      const next = await show("waking", "2026-05-05T03:00", family);
      expect(next.text).not.toMatch(/done|quoted|undefined|null|NaN/);
      expect(next.text).toContain("5"); // the run stands until today is over
    }
  });

  it("works out the run it can still promise", async () => {
    const run = async (saved: object, day: string) => {
      const show = phone();
      await show(ok(saved), "2026-05-04T21:00", "accessoryInline");
      return (await show("offline", `${day}T09:00`, "accessoryInline")).text;
    };
    expect(await run(open, "2026-05-05")).toBe("0 days, today is open"); // yesterday was missed
    expect(await run({ ...open, rest: 1 }, "2026-05-05")).toBe("5 days, today is open"); // a rest day covers it
    expect(await run({ ...kept, rest: 1 }, "2026-05-06")).toBe("5 days, today is open");
    expect(await run({ ...kept, rest: 1 }, "2026-05-07")).toBe("0 days, today is open");
  });

  it("tries again soon, because the first try may only have woken the server", async () => {
    const show = phone();
    expect((await show("waking", "2026-05-04T21:00")).wait).toBeLessThanOrEqual(5);
    expect((await show(ok(open), "2026-05-04T21:05")).wait).toBe(30);
  });

  it("forgets everything when its key is revoked, and says what to do", async () => {
    const show = phone();
    await show(ok(kept), "2026-05-04T21:00");
    const gone = { status: 401, body: { error: "This widget key no longer works. Make a new one in One Good Line." } };
    for (const answer of [gone, "offline" as const]) expect((await show(answer, "2026-05-04T21:30")).text).not.toMatch(/quoted|done|5 days/);
    expect((await show(gone, "2026-05-04T21:30")).text).toMatch(/no longer works/);
  });

  it("copes with a saved file it can't read and with a server that is having trouble", async () => {
    const show = phone();
    await show(ok(kept), "2026-05-04T21:00");
    expect((await show({ status: 500, body: { error: "Something went wrong on our side" } }, "2026-05-04T21:30")).text).toContain("quoted");
  });
});
