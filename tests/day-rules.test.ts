import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as deleteHighlight } from "@/app/api/highlights/[id]/route";
import { POST as postHighlight } from "@/app/api/highlights/route";
import { GET as todayGet } from "@/app/api/today/route";
import { getDb, schema } from "@/db";
import { getCorpus } from "@/lib/corpus";
import type { Today } from "@/lib/day";
import { nudgeDue, nudgeReader, type NudgeState } from "@/lib/nudges";
import { NUDGE_DEFAULTS, updateSettings } from "@/lib/settings";
import { addDays, readerDay, runOf } from "@/lib/streak";
import { params, req, signUp } from "./helpers";

const send = vi.hoisted(() => vi.fn());
/** Something that happens while the morning message is being written. */
const meanwhile = vi.hoisted(() => ({ run: async () => {} }));
vi.mock("@/lib/taste", async (orig) => {
  const real = await orig<typeof import("@/lib/taste")>();
  return { ...real, getSlate: async (o: Parameters<typeof real.getSlate>[0]) => (await meanwhile.run(), real.getSlate(o)) };
});
vi.mock("web-push", async (orig) => ({ ...(await orig<object>()), sendNotification: send }));
beforeEach(() => void send.mockReset().mockResolvedValue({ statusCode: 201 }));

const HOUR = 3_600_000;

describe("when a day ends", () => {
  it("is 3 in the morning by the clock on the wall, also on the nights the clocks change", () => {
    const at = (iso: string, tz = "America/New_York") => readerDay(Date.parse(iso), tz);
    expect(at("2026-11-01T02:30:00-05:00")).toBe("2026-10-31"); // back an hour: 2:30 comes four hours after midnight
    expect(at("2026-11-01T03:00:00-05:00")).toBe("2026-11-01");
    expect(at("2026-03-08T01:59:00-05:00")).toBe("2026-03-07"); // forward an hour: 3:00 comes two hours after midnight
    expect(at("2026-03-08T03:00:00-04:00")).toBe("2026-03-08");
  });

  it("never goes backwards or skips a date, in any zone, over a year", () => {
    for (const tz of ["America/New_York", "Europe/London", "Australia/Lord_Howe", "America/Santiago", "Asia/Kathmandu", "Pacific/Kiritimati", "Pacific/Pago_Pago", null]) {
      let last = readerDay(Date.UTC(2026, 0, 1), tz);
      for (let at = Date.UTC(2026, 0, 1); at < Date.UTC(2027, 0, 1); at += HOUR / 2) {
        const day = readerDay(at, tz);
        if (day !== last) expect(day).toBe(addDays(last, 1));
        last = day;
      }
    }
  });
});

describe("runs", () => {
  /** The rules read off the You page, one day at a time, written without looking at runOf. */
  const model = (kept: boolean[]) => {
    let [run, best, saved, earned] = [0, 0, 0, 0];
    kept.forEach((k, i) => {
      if (k) {
        [run, earned] = [run + 1, earned + 1];
        if (earned === 7) [saved, earned] = [Math.min(2, saved + 1), 0];
      } else if (i < kept.length - 1 && run) {
        if (saved) saved -= 1;
        else [run, earned] = [0, 0];
      }
      best = Math.max(best, run);
    });
    return { current: run, longest: best, rest: saved };
  };

  it("match a simple model over random histories", () => {
    let seed = 11;
    const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    for (let n = 0; n < 3000; n++) {
      const chance = 0.5 + random() * 0.5;
      const history = Array.from({ length: 1 + Math.floor(random() * 60) }, () => random() < chance);
      const kept = history.flatMap((k, i) => (k ? [addDays("2026-01-20", i)] : []));
      expect(runOf(kept, addDays("2026-01-20", history.length - 1))).toMatchObject(model(history));
    }
  });

  it("don't shrink for someone who flies back over the date line after keeping a line", () => {
    const kept = ["2026-05-01", "2026-05-02", "2026-05-03"];
    expect(runOf(kept, "2026-05-02").current).toBe(3);
    expect(runOf(["2026-05-01", "2026-05-03"], "2026-05-02").current).toBe(2);
  });
});

describe("through the routes", () => {
  let ada: Awaited<ReturnType<typeof signUp>>;
  let ids: number[];
  beforeAll(async () => {
    ada = await signUp("rules-ada");
    ids = (await getCorpus()).essays.slice(0, 3).map((e) => e.id);
  });
  const from = (tz: string) => `${ada.cookie}; tz=${encodeURIComponent(tz)}`;
  const keep = async (quote: string, essayId: number, tz = "UTC") =>
    ((await (await postHighlight(req("/api/highlights", { method: "POST", cookie: from(tz), body: { essayId, quote, startOffset: 0, endOffset: quote.length } }))).json()) as { highlight: { id: number } }).highlight.id;
  const remove = (id: number, tz = "UTC") => deleteHighlight(req(`/api/highlights/${id}`, { method: "DELETE", cookie: from(tz) }), params({ id: String(id) }));
  const today = async (tz = "UTC") => ((await (await todayGet(req("/api/today", { cookie: from(tz) }))).json()) as { today: Today }).today;

  it("two devices finishing at once close one day", async () => {
    const made = await Promise.all([keep("From the phone.", ids[0]), keep("From the laptop.", ids[1])]);
    expect((await today()).run.current).toBe(1);
    // Removing one of the two leaves a line, so the day stays kept whichever closed it.
    const [row] = await getDb().select().from(schema.days).where(eq(schema.days.userId, ada.user.id));
    await remove(row.highlightId!);
    const now = await today();
    expect(now.week.at(-1)!.state).toBe("kept");
    expect(now.line).not.toBeNull();
    await remove(made.find((id) => id !== row.highlightId)!);
    expect((await today()).week.at(-1)!.state).toBe("open");
  });

  it("removing the line opens the day it closed, on a device in another zone too", async () => {
    // These two are 25 hours apart, so they never share a date.
    await today("Pacific/Pago_Pago");
    const id = await keep("Kept on the far side of the date line.", ids[0], "Pacific/Kiritimati");
    await remove(id, "Pacific/Kiritimati");
    expect((await today("Pacific/Kiritimati")).week.at(-1)!.state).toBe("open");
  });

  it("nothing is sent on a Sunday whose line is already kept, and one nudge when two servers wake at once", async () => {
    const sunday = Date.UTC(2030, 2, 17, 8, 15);
    await getDb().insert(schema.pushSubscriptions).values({ userId: ada.user.id, endpoint: "https://web.push.apple.com/rules", p256dh: "k", auth: "a", createdAt: 1 });
    await updateSettings(ada.user.id, { tz: "UTC", seenAt: sunday - HOUR });
    const id = await keep("A line from the week.", ids[2]);
    const day = (d: string) => ({ userId: ada.user.id, day: d, essayId: ids[2], highlightId: id, createdAt: 1 });
    await getDb().insert(schema.days).values([day("2030-03-15"), day("2030-03-17")]);
    expect(await nudgeReader(ada.user.id, sunday)).toBeNull();
    expect(send).not.toHaveBeenCalled();
    await getDb().delete(schema.days).where(eq(schema.days.day, "2030-03-17"));
    const sent = await Promise.all(Array.from({ length: 6 }, () => nudgeReader(ada.user.id, sunday)));
    expect(sent.filter(Boolean)).toEqual(["sunday"]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("a line kept while the nudge is being written stops it", async () => {
    const tuesday = Date.UTC(2030, 2, 19, 8, 15);
    await updateSettings(ada.user.id, { tz: "UTC", seenAt: tuesday - HOUR });
    meanwhile.run = async () => void (await getDb().insert(schema.days).values({ userId: ada.user.id, day: "2030-03-19", essayId: ids[0], createdAt: tuesday }));
    expect(await nudgeReader(ada.user.id, tuesday).finally(() => (meanwhile.run = async () => {}))).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect((await getDb().select().from(schema.nudges)).filter((n) => n.day === "2030-03-19")).toHaveLength(0);
  });

  it("a push service stops trying when the reader's day is over", async () => {
    const late = Date.UTC(2030, 2, 20, 23, 50);
    await updateSettings(ada.user.id, { tz: "UTC", seenAt: late - HOUR, nudges: { ...NUDGE_DEFAULTS, evening: "23:45" } });
    expect(await nudgeReader(ada.user.id, late)).toBe("evening");
    expect(send.mock.calls[0][2].TTL).toBeLessThanOrEqual((3 * 60 + 10) * 60);
    expect(send.mock.calls[0][2].TTL).toBeGreaterThan(3 * 3600);
  });

  it("devices that are gone are forgotten, busy ones are kept, and the rest still hear", async () => {
    const t = schema.pushSubscriptions;
    await getDb().delete(t);
    const status: Record<string, number> = { fine: 201, missing: 404, gone: 410, busy: 429, broken: 500 };
    await getDb().insert(t).values(Object.keys(status).map((name) => ({ userId: ada.user.id, endpoint: `https://web.push.apple.com/${name}`, p256dh: "k", auth: "a", createdAt: 1 })));
    send.mockImplementation(async ({ endpoint }: { endpoint: string }) => {
      const code = status[endpoint.split("/").at(-1)!];
      if (code >= 400) throw Object.assign(new Error("no"), { statusCode: code });
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const day = Date.UTC(2030, 2, 21, 8, 15);
    await updateSettings(ada.user.id, { seenAt: day - HOUR });
    expect(await nudgeReader(ada.user.id, day)).toBe("morning");
    expect(await nudgeReader(ada.user.id, day + 60_000)).toBeNull();
    quiet.mockRestore();
    expect(send).toHaveBeenCalledTimes(5);
    expect((await getDb().select().from(t)).map((s) => s.endpoint.split("/").at(-1)).sort()).toEqual(["broken", "busy", "fine"]);
    // Deleting the account takes its devices with it.
    await getDb().delete(schema.user).where(eq(schema.user.id, ada.user.id));
    expect(await getDb().select().from(t)).toHaveLength(0);
  });
});

describe("nudges through a day", () => {
  it("are at most two, inside their hours, none once the day is done, whenever the server wakes", () => {
    let seed = 5;
    const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    for (let n = 0; n < 3000; n++) {
      const sentToday = new Set<"morning" | "evening" | "sunday">();
      const keptAt = random() * 2000;
      const weekday = Math.floor(random() * 7);
      for (let minutes = Math.floor(random() * 300); minutes < 1440; minutes += 1 + Math.floor(random() * 200)) {
        const state: NudgeState = { now: minutes * 60_000, minutes, weekday, dayKept: minutes >= keptAt, weekKept: 3, sentToday, ignored: 0, lastSentAt: null };
        const kind = nudgeDue(NUDGE_DEFAULTS, state);
        if (!kind) continue;
        expect(sentToday.has(kind)).toBe(false);
        expect(state.dayKept).toBe(false);
        expect(minutes >= (kind === "evening" ? 1230 : 490) && minutes < (kind === "evening" ? 1350 : 610)).toBe(true);
        sentToday.add(kind);
      }
      expect(sentToday.size).toBeLessThanOrEqual(2);
    }
  });

  it("still come once a week to someone who only wants the evening one and has ignored three", () => {
    const now = Date.UTC(2030, 2, 13, 20, 45);
    const s: NudgeState = { now, minutes: 1245, weekday: 3, dayKept: false, weekKept: 0, sentToday: new Set(), ignored: 3, lastSentAt: now - 7 * 24 * HOUR };
    expect(nudgeDue({ ...NUDGE_DEFAULTS, morning: null }, s)).toBe("evening");
    expect(nudgeDue({ ...NUDGE_DEFAULTS, morning: null }, { ...s, lastSentAt: now - 24 * HOUR })).toBeNull();
  });
});
