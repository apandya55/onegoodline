import { inspect } from "node:util";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { GET as essayGet } from "@/app/api/essays/[id]/route";
import { GET as healthGet } from "@/app/api/health/route";
import { POST as postHighlight } from "@/app/api/highlights/route";
import { POST as postNote } from "@/app/api/notes/route";
import { POST as slatePost } from "@/app/api/recommendations/route";
import { GET as settingsGet } from "@/app/api/settings/route";
import { getDb, schema } from "@/db";
import { visitorIp } from "@/lib/ip";
import { safeNext } from "@/lib/next-path";
import { params, req, signUp } from "./helpers";

describe("requests that would hurt a small server", () => {
  it("refuses a huge body, with or without a length", async () => {
    const huge = { window: "10", exclude: Array(100_000).fill(1) };
    expect((await slatePost(req("/api/recommendations", { method: "POST", body: huge }))).status).toBe(413);
    expect((await authPost(req("/api/auth/sign-in/email", { method: "POST", body: huge }))).status).toBe(413);
    const lying = new Request("http://localhost:3000/api/recommendations", { method: "POST", headers: { "content-length": "2" }, body: JSON.stringify(huge) });
    expect((await slatePost(lying)).status).toBe(413);
  });

  it("still takes a guest's longest history", async () => {
    const guest = Array.from({ length: 300 }, (_, i) => ({ essayId: i + 1, reaction: "forgettable", bailed: false, maxScroll: 0.123456789, saved: false, at: Date.now() }));
    expect((await slatePost(req("/api/recommendations", { method: "POST", body: { guest, exclude: Array.from({ length: 1000 }, (_, i) => i + 1) } }))).status).toBe(200);
  });

  it("keeps the handle, and stores no picture and only a short browser name with an account", async () => {
    const u = await signUp("picture-check");
    const res = await authPost(new Request("http://localhost:3000/api/auth/update-user", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie: u.cookie }, body: JSON.stringify({ name: "Kept", handle: "admin", image: "x".repeat(50_000) }) }));
    expect(res.status).toBe(200);
    const signIn = await authPost(new Request("http://localhost:3000/api/auth/sign-in/email", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", "user-agent": "U".repeat(9000) }, body: JSON.stringify({ email: "picture-check@example.com", password: "correct-horse-battery" }) }));
    expect(signIn.status).toBe(200);
    const [row] = await getDb().select().from(schema.user).where(eq(schema.user.id, u.user.id));
    expect(row).toMatchObject({ name: "Kept", handle: "picture-check", image: null });
    const sessions = await getDb().select().from(schema.session).where(eq(schema.session.userId, u.user.id));
    expect(Math.max(...sessions.map((s) => s.userAgent?.length ?? 0))).toBe(200);
  });

  it("stops an account at 3,000 lines and notes", async () => {
    const u = await signUp("hoarder");
    const now = Date.now();
    await getDb().insert(schema.notes).values(Array.from({ length: 3000 }, () => ({ userId: u.user.id, essayId: null, kind: "note" as const, body: "x", isPublic: false, embedding: Buffer.alloc(1536), embeddingModel: "test", createdAt: now, updatedAt: now })));
    const res = await postNote(req("/api/notes", { method: "POST", cookie: u.cookie, body: { body: "one more" } }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("3,000");
  });

  it("answers bad numbers as bad requests and keeps private words out of the log", async () => {
    const u = await signUp("log-check");
    const [essay] = await getDb().select({ id: schema.essays.id }).from(schema.essays).limit(1);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await essayGet(req("/api/essays/99999999999"), params({ id: "99999999999" }))).status).toBe(400);
    const line = { essayId: essay.id, quote: "PRIVATE", startOffset: 0, endOffset: 1 };
    expect((await postHighlight(req("/api/highlights", { method: "POST", cookie: u.cookie, body: { ...line, startOffset: 99_999_999_999 } }))).status).toBe(400);
    const bio = await authPost(new Request("http://localhost:3000/api/auth/update-user", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie: u.cookie }, body: JSON.stringify({ bio: "PRIVATE\0" }) }));
    expect(bio.status).toBe(400);
    const { loggable } = await import("@/lib/log");
    const { DrizzleQueryError } = await import("drizzle-orm/errors");
    const kept = String(loggable(new DrizzleQueryError("insert into notes values ($1)", ["PRIVATE"], Object.assign(new Error("disk full"), { code: "53100" }))));
    expect(kept).toContain("53100");
    expect(kept).not.toContain("PRIVATE");
    expect(inspect(log.mock.calls, { depth: 9 })).not.toContain("PRIVATE");
    log.mockRestore();
  });

  it("slows one reader down without touching another, or the health check", async () => {
    const [a, b] = [await signUp("busy-one"), await signUp("calm-one")];
    let status = 200;
    for (let i = 0; i < 3200 && status === 200; i++) status = (await settingsGet(req("/api/settings", { cookie: a.cookie }))).status;
    expect(status).toBe(429);
    expect((await settingsGet(req("/api/settings", { cookie: b.cookie }))).status).toBe(200);
    expect((await healthGet(req("/api/health"))).status).toBe(200);
  }, 60_000);
});

it("counts a whole IPv6 network as one visitor", () => {
  const at = (ip: string) => visitorIp(new Headers({ "x-real-ip": ip }));
  expect(at("2001:db8:1:2::1")).toBe(at("2001:db8:1:2:ffff::9"));
  expect(at("2001:db8:1:2::1")).not.toBe(at("2001:db8:1:3::1"));
});

it("only goes to this site after signing in", () => {
  for (const bad of [null, "", "library", "https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "/\n/evil.test", "/.//evil.test", "/x/..//evil.test"]) expect(safeNext(bad)).toBe("/");
  expect(safeNext("/share?url=https%3A%2F%2Fa.test%2F#x")).toBe("/share?url=https%3A%2F%2Fa.test%2F#x");
});
