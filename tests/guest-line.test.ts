import { and, asc, eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as postHighlight } from "@/app/api/highlights/route";
import { getDb, schema } from "@/db";
import { getCorpus } from "@/lib/corpus";
import { addDays, readerDay } from "@/lib/streak";
import { req, signUp } from "./helpers";

const DAY = 86_400_000;
const TZ = "America/New_York";
let ids: number[];
beforeAll(async () => void (ids = (await getCorpus()).essays.slice(0, 5).map((e) => e.id)));
afterEach(() => void vi.useRealTimers());

const bring = async (cookie: string, quote: string, keptAt?: number, essayId = ids[0]) => {
  const res = await postHighlight(req("/api/highlights", { method: "POST", cookie: `${cookie}; tz=${encodeURIComponent(TZ)}`, body: { essayId, quote, startOffset: 0, endOffset: quote.length, keptAt } }));
  expect(res.status).toBe(201);
  return (await res.json()) as { highlight: { id: number; createdAt: number }; closed: object | null };
};
const daysOf = async (userId: string) => (await getDb().select({ day: schema.days.day }).from(schema.days).where(eq(schema.days.userId, userId)).orderBy(asc(schema.days.day))).map((d) => d.day);
const linesOf = (userId: string) => getDb().select().from(schema.highlights).where(eq(schema.highlights.userId, userId));

describe("a line kept before there was an account", () => {
  const today = () => readerDay(Date.now(), TZ);

  it("counts on the day it was kept, and leaves today open", async () => {
    const cy = await signUp("guest-cy");
    const keptAt = Date.now() - 2 * DAY;
    const { highlight, closed } = await bring(cy.cookie, "Kept two days ago.", keptAt);
    expect(highlight.createdAt).toBe(keptAt);
    expect(closed).toBeNull();
    expect(await daysOf(cy.user.id)).toEqual([addDays(today(), -2)]);
    expect((await bring(cy.cookie, "Kept now.")).closed).not.toBeNull();
    expect(await daysOf(cy.user.id)).toEqual([addDays(today(), -2), today()]);
  });

  it("closes today when it was kept today", async () => {
    const di = await signUp("guest-di");
    expect((await bring(di.cookie, "Kept a moment ago.", Date.now() - 1000)).closed).not.toBeNull();
    expect(await daysOf(di.user.id)).toEqual([today()]);
  });

  it("can't be used to claim past days: one from before the account, a week back at most", async () => {
    const ed = await signUp("guest-ed");
    await bring(ed.cookie, "Too long ago.", Date.now() - 9 * DAY);
    expect(await daysOf(ed.user.id)).toEqual([]);
    for (const back of [3, 2, 1]) await bring(ed.cookie, `Claimed ${back} days ago.`, Date.now() - back * DAY);
    expect(await daysOf(ed.user.id)).toEqual([addDays(today(), -3)]);
    await bring(ed.cookie, "From tomorrow.", Date.now() + DAY);
    expect(await daysOf(ed.user.id)).toEqual([addDays(today(), -3), today()]);
    expect(await linesOf(ed.user.id)).toHaveLength(5); // every line is kept, whatever it closed
  });

  it("closes no past day in an account that already existed, and nothing twice in one that has today", async () => {
    const flo = await signUp("guest-flo");
    await getDb().update(schema.user).set({ createdAt: new Date(Date.now() - 30 * DAY) }).where(eq(schema.user.id, flo.user.id));
    await bring(flo.cookie, "Kept yesterday, signed out.", Date.now() - DAY);
    expect(await daysOf(flo.user.id)).toEqual([]);
    const first = await bring(flo.cookie, "Kept signed in.");
    expect((await bring(flo.cookie, "Kept signed out, same day.", Date.now() - 1000, ids[1])).closed).toBeNull();
    const [row] = await getDb().select().from(schema.days).where(and(eq(schema.days.userId, flo.user.id), eq(schema.days.day, today())));
    expect(row.highlightId).toBe(first.highlight.id);
  });

  it("is saved once when the answer got lost and the browser sends it again", async () => {
    const gil = await signUp("guest-gil");
    const keptAt = Date.now() - 5000;
    const one = await bring(gil.cookie, "Sent twice.", keptAt);
    expect((await bring(gil.cookie, "Sent twice.", keptAt)).highlight.id).toBe(one.highlight.id);
    expect(await linesOf(gil.user.id)).toHaveLength(1);
  });
});
