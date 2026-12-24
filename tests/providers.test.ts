import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as authGet, POST as authPost } from "@/app/api/auth/[...all]/route";
import { GET as meGet, PATCH as mePatch } from "@/app/api/me/route";
import { getDb, schema } from "@/db";
import { isStandIn } from "@/lib/handle";
import { req, signUp } from "./helpers";

process.env.GOOGLE_CLIENT_ID = "google-id";
process.env.GOOGLE_CLIENT_SECRET = "google-secret";
process.env.GITHUB_CLIENT_ID = "github-id";
process.env.GITHUB_CLIENT_SECRET = "github-secret";

interface Person { id: string; name: string; email: string | null; verified?: boolean }
let person: Person;
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const answer = (o: unknown) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });

/** Google and GitHub, as far as the server can tell. Any other address fails the test. */
beforeAll(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    const verified = person.verified ?? true;
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const now = Math.floor(Date.now() / 1000);
      const claims = { sub: person.id, name: person.name, email: person.email, email_verified: verified, picture: "https://example.com/me.png", iss: "https://accounts.google.com", aud: "google-id", iat: now, exp: now + 3600 };
      return answer({ access_token: "secret-access", refresh_token: "secret-refresh", id_token: `${b64({ alg: "RS256" })}.${b64(claims)}.x`, token_type: "Bearer", expires_in: 3600 });
    }
    if (url.startsWith("https://github.com/login/oauth/access_token")) return answer({ access_token: "secret-access", token_type: "bearer", scope: "user:email" });
    if (url === "https://api.github.com/user") return answer({ id: Number(person.id), login: "someone", name: person.name, email: null, avatar_url: "https://example.com/me.png" });
    if (url === "https://api.github.com/user/emails") return answer(person.email ? [{ email: person.email, primary: true, verified }] : []);
    throw new Error(`Unexpected request to ${url}`);
  });
});
afterEach(() => void delete process.env.INVITE_CODE);

const jar = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
let visitor = 0; // each visit comes from its own address, so the limit on tries doesn't add up
const post = (path: string, body: object, cookie = "") => authPost(new Request(`http://localhost:3000/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", "x-real-ip": `203.0.113.${++visitor}`, cookie }, body: JSON.stringify(body) }));

/** Goes to the other site and comes back, the way a browser would. */
async function visit(provider: "google" | "github", who: Person, { cookie = "", path = "/sign-in/social" } = {}) {
  person = who;
  const start = await post(path, { provider, callbackURL: "/line", errorCallbackURL: "/signin?next=%2Fline" }, cookie);
  expect(start.status).toBe(200);
  const there = new URL(((await start.json()) as { url: string }).url);
  const back = await authGet(new Request(`http://localhost:3000/api/auth/callback/${provider}?code=abc&state=${there.searchParams.get("state")}`, { headers: { cookie: [cookie, jar(start)].filter(Boolean).join("; ") } }));
  expect(back.status).toBe(302);
  return { there, to: back.headers.get("location")!, cookie: jar(back) };
}
const me = async (cookie: string) => ((await (await meGet(req("/api/me", { cookie }))).json()) as { user: { name: string; email: string; handle: string; hasPassword: boolean; providers: Array<{ id: string; connected: boolean }> } | null }).user;

describe("signing in with Google and GitHub", () => {
  it("makes an account the first time, finds it again the next, and keeps no keys or picture", async () => {
    const first = await visit("google", { id: "g-1", name: "Ida Example", email: "ida@example.com" });
    expect(first.to).toBe("/line");
    expect(first.there.host).toBe("accounts.google.com");
    expect(first.there.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/auth/callback/google");
    const ida = (await me(first.cookie))!;
    expect(ida).toMatchObject({ name: "Ida Example", email: "ida@example.com", hasPassword: false, providers: [{ id: "google", connected: true }, { id: "github", connected: false }] });
    expect(isStandIn(ida.handle)).toBe(true); // not made from the name
    const again = await visit("google", { id: "g-1", name: "Ida Example", email: "ida@example.com" });
    expect((await me(again.cookie))!.handle).toBe(ida.handle);
    const [row] = await getDb().select().from(schema.user).where(eq(schema.user.email, "ida@example.com"));
    expect(row.image).toBeNull();
    const accounts = await getDb().select().from(schema.account).where(eq(schema.account.userId, row.id));
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ accessToken: null, refreshToken: null, idToken: null });
  });

  it("asks GitHub only for the email address", async () => {
    const { there, cookie } = await visit("github", { id: "42", name: "Jo", email: "jo@example.com" });
    expect(there.searchParams.get("scope")).toBe("user:email");
    expect(await me(cookie)).toMatchObject({ name: "Jo", email: "jo@example.com" });
  });

  it("knows one person by both, when both vouch for the same address", async () => {
    const g = await me((await visit("google", { id: "g-2", name: "Kit", email: "kit@example.com" })).cookie);
    const h = await me((await visit("github", { id: "43", name: "Kit", email: "kit@example.com" })).cookie);
    expect(h!.handle).toBe(g!.handle);
  });

  it("never opens a password account because the address matches, but its owner can connect it", async () => {
    const lee = await signUp("provider-lee");
    const google = { id: "g-3", name: "Lee", email: "provider-lee@example.com" };
    const refused = await visit("google", google);
    expect(refused.to).toMatch(/^\/signin\?next=%2Fline&error=account_not_linked/);
    expect(await me(refused.cookie)).toBeNull();
    expect((await visit("google", google, { cookie: lee.cookie, path: "/link-social" })).to).toBe("/line");
    const now = await me((await visit("google", google)).cookie);
    expect(now).toMatchObject({ handle: "provider-lee", hasPassword: true });
  });

  it("won't connect one Google account to two readers", async () => {
    const max = await signUp("provider-max");
    const taken = await visit("google", { id: "g-1", name: "Ida Example", email: "ida@example.com" }, { cookie: max.cookie, path: "/link-social" });
    expect(taken.to).toContain("error=account_already_linked_to_different_user");
  });

  it("says so when there is no address, or when the reader pressed cancel", async () => {
    expect((await visit("github", { id: "44", name: "Nobody", email: null })).to).toContain("error=email_not_found");
    const start = await post("/sign-in/social", { provider: "google", callbackURL: "/", errorCallbackURL: "/signup" });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state");
    const back = await authGet(new Request(`http://localhost:3000/api/auth/callback/google?error=access_denied&state=${state}`, { headers: { cookie: jar(start) } }));
    expect(back.headers.get("location")).toBe("/signup?error=access_denied");
  });

  it("can't be used to get around an invite code, and still lets readers in", async () => {
    process.env.INVITE_CODE = "garden-party";
    expect((await visit("google", { id: "g-9", name: "New", email: "new@example.com" })).to).toContain("error=invite_needed");
    expect(await getDb().select().from(schema.user).where(eq(schema.user.email, "new@example.com"))).toHaveLength(0);
    expect((await visit("google", { id: "g-1", name: "Ida Example", email: "ida@example.com" })).to).toBe("/line");
  });

  it("lets a stand-in handle be swapped once, and no other", async () => {
    const { cookie } = await visit("google", { id: "g-5", name: "Oda", email: "oda@example.com" });
    const patch = (handle: string, c = cookie) => mePatch(req("/api/me", { method: "PATCH", cookie: c, body: { handle } }));
    expect((await patch("admin")).status).toBe(400);
    expect((await patch("provider-lee")).status).toBe(400);
    expect((await patch("Oda-Reads")).status).toBe(200);
    expect((await me(cookie))!.handle).toBe("oda-reads");
    expect((await patch("oda-again")).status).toBe(400);
    expect((await patch("someone-else", (await signUp("provider-pia")).cookie)).status).toBe(400);
  });

  it("can delete an account that has no password", async () => {
    const { cookie } = await visit("google", { id: "g-6", name: "Quinn", email: "quinn@example.com" });
    expect((await post("/delete-user", {}, cookie)).status).toBe(200);
    expect(await getDb().select().from(schema.account).where(eq(schema.account.accountId, "g-6"))).toHaveLength(0);
  });
});
