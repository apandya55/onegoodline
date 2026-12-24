import fs from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Full journeys per viewport against the production server, each project on its own fresh copy of
 * the seeded corpus. Every page is watched for console errors, uncaught errors, failed or ≥400
 * responses, and (at 390px) horizontal overflow. Deliberate 401/403 probes go through
 * `page.request`, which the watcher doesn't see.
 */

const ARTICLE_URL = "https://slatestarcodex.com/2014/07/30/meditations-on-moloch/";
const PASSWORD = "a-long-test-password";

/** Next keeps the previous route mounted but hidden (React Activity): only match what is on screen. */
const tid = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });

function watch(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (u.hostname === "localhost" && r.status() >= 400) problems.push(`http ${r.status()}: ${r.request().method()} ${u.pathname}`);
  });
  page.on("requestfailed", (r) => {
    const u = new URL(r.url());
    if (u.hostname === "localhost" && !/ERR_ABORTED|NS_BINDING_ABORTED/.test(r.failure()?.errorText ?? "")) problems.push(`failed: ${u.pathname} ${r.failure()?.errorText}`);
  });
  return problems;
}

async function noOverflow(page: Page, label: string) {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, `${label}: horizontal overflow (${sw} > ${cw})`).toBeLessThanOrEqual(cw);
}

async function slateIds(page: Page, w: string): Promise<number[]> {
  await expect(page.locator(`[data-slate-window="${w}"]`).filter({ visible: true })).toBeVisible();
  return [
    Number(await tid(page, "hero").getAttribute("data-essay-id")),
    ...(await tid(page, "queue-card").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-essay-id"))))),
  ];
}

async function selectText(page: Page) {
  await page.evaluate(() => {
    const p = Array.from(document.querySelectorAll('[data-testid="article"] p'))
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .find((el) => (el.textContent ?? "").length > 120)!;
    p.scrollIntoView({ block: "center" });
    const node = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode() as Text;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, Math.min(node.length, 60));
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  });
}

async function signUpAs(page: Page, handle: string, next = "/") {
  await page.goto(`/signup?next=${encodeURIComponent(next)}`);
  await tid(page, "name").fill(handle[0].toUpperCase() + handle.slice(1));
  await tid(page, "handle").fill(handle);
  await tid(page, "email").fill(`${handle}@example.com`);
  await tid(page, "password").fill(PASSWORD);
  await tid(page, "auth-submit").click();
  await page.waitForURL((u) => u.pathname === next);
}

const essayState = async (request: APIRequestContext, id: number) => (await (await request.get(`/api/essays/${id}`)).json()) as { state: { reaction: string | null; bailed: boolean; rating: number | null } | null; notes: Array<{ id: number; body: string; isPublic: boolean }> };

test("guest → @alice: live re-rank, merge, vault, shelf, share links; @bob sees none of it", async ({ page, browser }, info) => {
  const problems = watch(page);
  const baseURL = info.project.use.baseURL!;

  /* ── 1. guest: windows, read, Sparked, live re-rank ── */
  await page.goto("/");
  await expect(tid(page, "hero")).toBeVisible();
  await noOverflow(page, "home (guest)");
  const bands: Record<string, [number, number]> = { "5": [0, 6], "10": [7, 14], "20": [15, 999] };
  for (const w of ["5", "20", "10"]) {
    await page.locator(`[data-window="${w}"]`).filter({ visible: true }).click();
    await expect(page.locator(`[data-slate-window="${w}"]`).filter({ visible: true })).toBeVisible();
    for (const t of await tid(page, "read-minutes").allTextContents()) {
      const m = parseInt(t, 10);
      expect(m).toBeGreaterThanOrEqual(bands[w][0]);
      expect(m).toBeLessThanOrEqual(bands[w][1]);
    }
  }
  await expect(page.locator('[data-testid="queue-card"][data-slot="explore"]').filter({ visible: true })).toHaveCount(1);
  await page.locator('[data-window="any"]').filter({ visible: true }).click();
  const before = await slateIds(page, "any");

  await tid(page, "read-hero").click();
  await expect(tid(page, "essay-title")).toBeVisible();
  const sparkedId = Number(page.url().match(/essays\/(\d+)/)![1]);
  const sparkedTitle = (await tid(page, "essay-title").textContent())!.trim();
  await noOverflow(page, "reader (guest)");
  await tid(page, "end").scrollIntoViewIfNeeded();
  await tid(page, "react-sparked").click();
  await expect(tid(page, "react-sparked")).toHaveAttribute("aria-pressed", "true");
  await expect(tid(page, "guest-nudge")).toBeVisible();
  await expect(tid(page, "next-up")).toContainText(sparkedTitle.slice(0, 18)); // reason names the essay just sparked
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("onegoodline:guest-signals") ?? "[]").length)).toBeGreaterThan(0);

  await page.goto("/");
  const after = await slateIds(page, "any");
  expect(after).not.toEqual(before);
  expect(after).not.toContain(sparkedId);
  await expect(tid(page, "reason")).toContainText(sparkedTitle.slice(0, 18));
  await expect(tid(page, "guest-nudge")).toBeVisible();

  /* ── 2. sign up as @alice: guest history merges ── */
  await signUpAs(page, "alice");
  await expect(tid(page, "hero")).toBeVisible(); // merged history counts as calibration: no onboarding wall
  const merged = await essayState(page.request, sparkedId);
  expect(merged.state?.reaction).toBe("sparked");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("onegoodline:guest-signals") ?? "[]").length)).toBe(0);

  /* ── discovery dial ── */
  await page.goto("/taste");
  await noOverflow(page, "taste");
  // The dial moves before the server answers, so wait for the save before asking for picks.
  const dialSaved = () => page.waitForResponse((r) => r.url().endsWith("/api/settings") && r.request().method() === "PUT");
  await Promise.all([dialSaved(), page.locator('[data-discovery="wildcard"]').filter({ visible: true }).click()]);
  await expect(page.locator('[data-discovery="wildcard"]').filter({ visible: true })).toHaveAttribute("data-checked", "true");
  const wild = await (await page.request.get("/api/recommendations?window=any")).json();
  expect(wild.items.filter((i: { slot: string }) => i.slot === "explore").length).toBe(5);
  await Promise.all([dialSaved(), page.locator('[data-discovery="balanced"]').filter({ visible: true }).click()]);
  await expect(page.locator('[data-discovery="balanced"]').filter({ visible: true })).toHaveAttribute("data-checked", "true");

  /* ── read: highlight + private note, bailout, Sparked + public takeaway ── */
  await page.goto("/");
  await page.locator('[data-window="any"]').filter({ visible: true }).click();
  await slateIds(page, "any");
  await tid(page, "read-hero").click();
  await expect(tid(page, "essay-title")).toBeVisible();
  const bailedId = Number(page.url().match(/essays\/(\d+)/)![1]);
  await selectText(page);
  await tid(page, "highlight-note").click();
  await tid(page, "note-input").fill("Private: the same argument about incentives I keep running into.");
  await tid(page, "note-save").click();
  // The first line of the day closes it.
  await expect(tid(page, "day-done")).toBeVisible();
  await expect(tid(page, "day-done")).toContainText("Today is done");
  await noOverflow(page, "day done");
  await tid(page, "day-done-close").click();
  await expect(page.locator('[data-testid="article"] mark[data-hid]').filter({ visible: true }).first()).toBeVisible();
  await tid(page, "bailout").click();
  await page.waitForURL((u) => /\/essays\/\d+/.test(u.pathname) && !u.pathname.endsWith(`/${bailedId}`));
  const bailed = await essayState(page.request, bailedId);
  expect(bailed.state).toMatchObject({ bailed: true, rating: -1 });

  await expect(tid(page, "essay-title")).toBeVisible();
  const sharedId = Number(page.url().match(/essays\/(\d+)/)![1]);
  await tid(page, "end").scrollIntoViewIfNeeded();
  await tid(page, "react-sparked").click();
  await expect(tid(page, "react-sparked")).toHaveAttribute("aria-pressed", "true");
  await tid(page, "spark-input").fill("Ideas compound when they collide across fields.");
  await tid(page, "spark-public").check();
  await tid(page, "spark-save").click();
  await expect(tid(page, "toast")).toContainText(/notes/);
  await tid(page, "shelf-toggle").click();
  await expect(tid(page, "shelf-toggle")).toHaveAttribute("aria-pressed", "true");
  await noOverflow(page, "reader (alice)");
  const publicNote = (await essayState(page.request, sharedId)).notes.find((n) => n.isPublic)!;
  expect(publicNote.body).toBe("Ideas compound when they collide across fields.");

  /* ── vault: standalone Quick Spark connects to essays, public shelf on, export ── */
  await page.goto("/notes");
  await tid(page, "quick-spark").fill("Institutions decay when nobody remembers why the rules were written; history keeps repeating that lesson.");
  await tid(page, "quick-spark-save").click();
  await expect(tid(page, "quick-spark-connections")).toBeVisible({ timeout: 30_000 });
  await expect(tid(page, "spark-essay-match").first()).toBeVisible();
  await expect(tid(page, "vault-item").filter({ hasText: "Institutions decay" })).toBeVisible();
  await expect(tid(page, "vault-item").filter({ hasText: "same argument about incentives" })).toBeVisible();
  await noOverflow(page, "notes");
  const [download] = await Promise.all([page.waitForEvent("download"), tid(page, "export-md").click()]);
  expect(download.suggestedFilename()).toMatch(/^one-good-line-notes-\d{4}-\d{2}-\d{2}\.md$/);
  const md = fs.readFileSync((await download.path())!, "utf8");
  expect(md).toContain("Ideas compound when they collide across fields.");
  expect(md).toContain("Institutions decay");

  /* ── history: everything opened, with how it ended ── */
  await page.goto("/history");
  await expect(page.locator(`[data-testid="history-item"][data-essay-id="${sparkedId}"]`)).toContainText("Sparked an idea");
  await expect(page.locator(`[data-testid="history-item"][data-essay-id="${bailedId}"]`)).toContainText("Swapped out");
  await noOverflow(page, "history");

  /* ── the owner's own handle page works before publishing, then account settings publish it ── */
  await page.goto("/u/alice");
  await expect(tid(page, "shelf-owner")).toContainText("Only you can see this");
  await expect(tid(page, "shelf-entry")).toHaveCount(1);
  await page.goto("/account");
  await tid(page, "bio").fill("Reads about cities, science and old ideas.");
  await tid(page, "save-profile").click();
  await expect(tid(page, "toast")).toContainText("Profile saved");
  await tid(page, "public-shelf-toggle").check();
  await expect(tid(page, "toast")).toContainText("Your shelf is public");
  await noOverflow(page, "account");

  /* ── + Add from the nav: a real essay URL is parsed, cleaned, embedded and opened ── */
  await tid(page, "open-add").click();
  await expect(tid(page, "add-url-dialog")).toBeVisible();
  await tid(page, "quick-add-url").fill(ARTICLE_URL);
  await tid(page, "quick-add-submit").click();
  await page.waitForURL(/\/essays\/\d+/, { timeout: 90_000 });
  await expect(tid(page, "essay-title")).toContainText(/Moloch/i);
  const addedId = Number(page.url().match(/essays\/(\d+)/)![1]);
  const added = (await (await page.request.get(`/api/essays/${addedId}`)).json()).essay;
  expect(added.embeddingDims).toBe(384);
  expect(added.wordCount).toBeGreaterThan(350);
  expect(added.contentHtml).not.toMatch(/<script|onerror=|onclick=/i);
  await noOverflow(page, "reader (added essay)");

  /* ── logged out: the shelf and the share link render, with sharp metadata ── */
  const guestCtx = await browser.newContext({ baseURL, viewport: info.project.use.viewport ?? undefined });
  const visitor = await guestCtx.newPage();
  const visitorProblems = watch(visitor);
  await visitor.goto("/history");
  await expect(tid(visitor, "history-empty")).toBeVisible();
  await visitor.goto("/u/alice");
  await expect(tid(visitor, "shelf")).toBeVisible();
  await expect(tid(visitor, "shelf")).toContainText("@alice");
  await expect(tid(visitor, "shelf")).toContainText("Reads about cities, science and old ideas.");
  await expect(tid(visitor, "shelf-entry")).toHaveCount(1);
  await expect(tid(visitor, "shelf")).toContainText("Ideas compound when they collide across fields.");
  await expect(tid(visitor, "shelf")).not.toContainText("same argument about incentives");
  await expect(tid(visitor, "shelf")).not.toContainText("Institutions decay");
  await noOverflow(visitor, "shelf (logged out)");

  const shareUrl = `/essays/${sharedId}?note=${publicNote.id}`;
  await visitor.goto(shareUrl);
  await expect(tid(visitor, "shared-note")).toContainText("Ideas compound when they collide across fields.");
  await noOverflow(visitor, "share link (logged out)");
  const og = async (prop: string) => visitor.locator(`meta[property="${prop}"]`).getAttribute("content");
  expect(await og("og:title")).toBeTruthy();
  expect(await og("og:description")).toContain("Ideas compound");
  const ogImage = (await og("og:image"))!;
  expect(ogImage).toMatch(new RegExp(`^${baseURL}/og/${sharedId}\\?note=${publicNote.id}$`));
  const card = await visitor.request.get(ogImage);
  expect(card.status()).toBe(200);
  expect(card.headers()["content-type"]).toBe("image/png");
  expect((await card.body()).length).toBeGreaterThan(10_000);
  expect(await visitor.locator('meta[name="twitter:card"]').getAttribute("content")).toBe("summary_large_image");

  /* ── @bob: none of alice's private data ── */
  await signUpAs(visitor, "bob");
  await expect(tid(visitor, "calibration")).toBeVisible(); // fresh account, no guest history: quick calibration
  await tid(visitor, "calibration-skip").click();
  await expect(tid(visitor, "hero")).toBeVisible();
  await visitor.goto("/notes");
  await expect(tid(visitor, "vault-empty")).toBeVisible();
  await expect(visitor.locator("body")).not.toContainText("same argument about incentives");
  await expect(visitor.locator("body")).not.toContainText("Institutions decay");
  const bobView = await essayState(visitor.request, bailedId);
  expect(JSON.stringify(bobView)).not.toContain("incentives");
  expect(bobView.state).toBeNull();
  const aliceNotes = (await (await page.request.get("/api/notes")).json()) as { groups: Array<{ items: Array<{ id: number; kind: string; text: string }> }> };
  const quick = aliceNotes.groups.flatMap((g) => g.items).find((i) => i.text.startsWith("Institutions decay"))!;
  expect((await visitor.request.patch(`/api/notes/${quick.id}`, { data: { isPublic: true } })).status()).toBe(403);
  expect((await visitor.request.delete(`/api/notes/${quick.id}`)).status()).toBe(403);
  await visitor.goto(`/essays/${sharedId}?note=${quick.id}`); // a private (and unrelated) note id on a share URL
  await expect(tid(visitor, "essay-title")).toBeVisible();
  await expect(tid(visitor, "shared-note")).toHaveCount(0);
  await expect(visitor.locator("body")).not.toContainText("Institutions decay");
  const bobOg = await visitor.locator('meta[property="og:description"]').getAttribute("content");
  expect(bobOg).not.toContain("Institutions decay");

  expect(visitorProblems, visitorProblems.join("\n")).toEqual([]);
  expect(problems, problems.join("\n")).toEqual([]);
  await guestCtx.close();
});

test("scraped essays from many sources render cleanly at this width", async ({ page }, info) => {
  const problems = watch(page);
  const slate = await (await page.request.get("/api/recommendations?window=any&limit=20")).json();
  const seenSources = new Set<string>();
  const picks = (slate.items as Array<{ id: number; sourceName: string }>).filter((i) => !seenSources.has(i.sourceName) && seenSources.add(i.sourceName)).slice(0, info.project.name === "mobile" ? 12 : 4);
  expect(picks.length).toBeGreaterThanOrEqual(info.project.name === "mobile" ? 10 : 4);
  for (const p of picks) {
    await page.goto(`/essays/${p.id}`);
    await expect(tid(page, "article")).toContainText(/\w{4,}/);
    await noOverflow(page, `essay ${p.id} (${p.sourceName})`);
    const wide = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid="article"] *'))
        .filter((el) => (el as HTMLElement).offsetParent !== null && !el.closest("pre,table"))
        .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
        .map((el) => el.tagName)
        .slice(0, 3),
    );
    expect(wide, `essay ${p.id}: elements wider than the screen`).toEqual([]);
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("health, auth enforcement and recommendation latency", async ({ page, request }) => {
  const h = await request.get("/api/health");
  expect(h.status()).toBe(200);
  const body = await h.json();
  expect(body).toMatchObject({ status: "ok", db: "ok" });
  expect(body.feeds.active).toBeGreaterThanOrEqual(20);
  expect(body.essays.embedded).toBeGreaterThanOrEqual(100);

  expect((await request.post("/api/notes", { data: { body: "x" } })).status()).toBe(401);
  expect((await request.post("/api/ingest", { data: { url: "http://169.254.169.254/latest/meta-data/" } })).status()).toBe(401);
  expect((await request.post("/api/cron/sync")).status()).toBe(401);
  await page.goto("/u/nobody-here");
  await expect(page.getByRole("heading", { name: "Nothing here" })).toBeVisible();

  const times: number[] = [];
  for (let i = 0; i < 60; i++) {
    const t0 = Date.now();
    const r = await request.get(`/api/recommendations?window=${["5", "10", "20", "any"][i % 4]}`);
    expect(r.ok()).toBe(true);
    times.push(Date.now() - t0);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(times.length * 0.95)];
  expect(p95, `p95 ${p95} ms`).toBeLessThan(150);
});

test("the library keeps going as you scroll, without repeats", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/library");
  await page.locator('[data-window="any"]').filter({ visible: true }).click();
  await expect(page.locator('[data-slate-window="any"]').filter({ visible: true })).toBeVisible();
  const cards = page.locator("[data-card-index]");
  for (let i = 0; i < 12 && (await cards.count()) < 40; i++) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(400);
  }
  const ids = await cards.evaluateAll((els) => els.map((e) => e.getAttribute("data-essay-id")));
  expect(ids.length).toBeGreaterThanOrEqual(40);
  expect(new Set(ids).size).toBe(ids.length);
  await noOverflow(page, "feed");
  expect(problems, problems.join("\n")).toEqual([]);
});

test("a day: read, tap a sentence, keep it, and see it on your line", async ({ page }, info) => {
  const problems = watch(page);
  await page.goto("/line");
  await expect(page.getByRole("heading", { name: "A line for every day you read" })).toBeVisible();
  await noOverflow(page, "line (guest)");

  await signUpAs(page, "dave");
  await tid(page, "calibration-skip").click();
  await expect(tid(page, "run")).toContainText("Keep a line today");
  await noOverflow(page, "today");
  await tid(page, "read-hero").click();
  await expect(tid(page, "article")).toBeVisible();

  await tid(page, "keep-line").click();
  await expect(tid(page, "keep-save")).toBeEnabled(); // a sentence is already chosen
  // Tap the first sentence of a paragraph that has more than one.
  const at = await page.evaluate(() => {
    const p = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="article"] p')).find((el) => el.offsetParent !== null && (el.textContent ?? "").length > 160)!;
    p.scrollIntoView({ block: "center" });
    const r = document.createRange();
    r.selectNodeContents(p);
    const line = r.getClientRects()[0];
    return { x: line.left + 30, y: line.top + line.height / 2, text: p.textContent! };
  });
  await page.mouse.click(at.x, at.y);
  await noOverflow(page, "choosing a line");
  await tid(page, "keep-save").click();
  await expect(tid(page, "day-done")).toBeVisible();
  await tid(page, "day-done-close").click();
  const kept = (await page.locator('[data-testid="article"] mark[data-hid]').filter({ visible: true }).allTextContents()).join("");
  expect(kept.length).toBeGreaterThan(2);
  expect(at.text.trim().startsWith(kept.trim())).toBe(true);

  // Keyboard: the arrows move the choice, Enter keeps it. The day is already done, so this one is quiet.
  await page.keyboard.press("l");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(tid(page, "toast")).toContainText("Kept");
  await expect(tid(page, "day-done")).toHaveCount(0);

  await page.goto("/");
  await expect(tid(page, "today-done")).toContainText("Today is done");
  await expect(tid(page, "run")).toContainText("1 day");
  await noOverflow(page, "today, done");
  await page.goto("/line");
  await expect(tid(page, "kept-line")).toHaveCount(1);
  await expect(tid(page, "line-stats")).toContainText("2 lines kept");
  await noOverflow(page, "line");
  await page.goto("/you");
  await expect(tid(page, "nudges")).toHaveAttribute("data-push", /off|blocked|unsupported/);
  await tid(page, "nudge-evening").uncheck();
  await expect.poll(async () => (await (await page.request.get("/api/settings")).json()).settings.nudges.evening).toBeNull();
  await tid(page, "widget-make").click();
  await expect(tid(page, "widget-script")).toHaveValue(/api\/widget/);
  await noOverflow(page, "you");
  if (info.project.name === "mobile") {
    await page.locator('nav[aria-label="Main"]').filter({ visible: true }).getByRole("link", { name: "Library" }).click();
    await page.waitForURL((u) => u.pathname === "/library");
  }
  expect(problems, problems.join("\n")).toEqual([]);
});

test("an account can change its password and be deleted", async ({ page, baseURL }) => {
  await signUpAs(page, "carol");
  await page.goto("/account");
  await tid(page, "current-password").fill(PASSWORD);
  await tid(page, "new-password").fill(`${PASSWORD}-2`);
  await tid(page, "change-password").click();
  await expect(tid(page, "toast")).toContainText("Password changed");
  await page.getByText("Delete my account").click();
  await tid(page, "delete-password").fill(`${PASSWORD}-2`);
  await tid(page, "delete-account").click();
  await page.waitForURL((u) => u.pathname === "/");
  expect((await page.request.post("/api/auth/sign-in/email", { headers: { origin: baseURL! }, data: { email: "carol@example.com", password: `${PASSWORD}-2` } })).status()).toBe(401);
});

test("an opened essay and the queue can be read offline", async ({ page, context }) => {
  await page.goto("/");
  await page.getByTestId("read-hero").click();
  await expect(page.getByTestId("article")).toBeVisible();
  const url = page.url();
  const cached = (path: string) => page.evaluate(async (p) => !!(await caches.match(p)), path);
  await expect.poll(() => cached(new URL(url).pathname), { timeout: 15_000 }).toBe(true);
  await context.setOffline(true);
  await page.goto(url);
  await expect(page.getByTestId("article")).toBeVisible();
  await context.setOffline(false);
});
