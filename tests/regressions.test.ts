import { describe, expect, it } from "vitest";
import { POST as ingest } from "@/app/api/ingest/route";
import { PUT as putSettings } from "@/app/api/settings/route";
import { DELETE as delSource } from "@/app/api/sources/[id]/route";
import { getAuth } from "@/lib/auth";
import { getCorpus } from "@/lib/corpus";
import { setSaved } from "@/lib/reading";
import { getSettings } from "@/lib/settings";
import { getSlate } from "@/lib/taste";
import { params, req, signUp } from "./helpers";

describe("regressions", () => {
  it("saving one setting leaves the others alone", async () => {
    const u = await signUp("settings-keeper");
    await putSettings(req("/api/settings", { method: "PUT", cookie: u.cookie, body: { discovery: "wildcard" } }));
    await putSettings(req("/api/settings", { method: "PUT", cookie: u.cookie, body: { window: "5" } }));
    expect(await getSettings(u.user.id)).toMatchObject({ discovery: "wildcard", window: "5" });
  });

  it("browsing never rate-limits the session check", async () => {
    for (let i = 0; i < 60; i++) expect((await getAuth().handler(req("/api/auth/get-session"))).status).toBe(200);
  });

  it("saved essays are listed, and never explained by themselves", async () => {
    const u = await signUp("saver");
    const essay = (await getCorpus()).essays[5];
    await setSaved(u.user.id, essay.id, true);
    const slate = await getSlate({ userId: u.user.id, window: "any", limit: 10 });
    expect(slate.saved.map((s) => s.id)).toEqual([essay.id]);
    const self = slate.items.find((i) => i.id === essay.id);
    if (self) expect(self.reason).toBe("You saved this for later");
  });

  it("a bad link gets a readable error; only the owner or adder can remove a source", async () => {
    const u = await signUp("late-comer");
    const bad = await ingest(req("/api/ingest", { method: "POST", cookie: u.cookie, body: { url: "nope" } }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/web address/);
    expect((await delSource(req("/api/sources/1", { method: "DELETE", cookie: u.cookie }), params({ id: "1" }))).status).toBe(403);
  });
});
