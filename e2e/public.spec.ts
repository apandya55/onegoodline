import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const tid = (page: Page, id: string) => page.getByTestId(id).filter({ visible: true });
const snap = async (page: Page, name: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.SHOTS_DIR) {
    await page.evaluate(() => document.fonts.ready.then(() => null));
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${page.viewportSize()!.width}.png`, animations: "disabled", scale: "css" });
  }
};

test("guest keeps one line, downloads the card and signs up without losing it", async ({ page }) => {
  await page.goto("/");
  await expect(tid(page, "hero")).toBeVisible();
  await expect(page.locator('[data-slate-window="5"]')).toBeVisible();
  await expect(tid(page, "open-add")).toHaveCount(0);
  await snap(page, "today");
  await tid(page, "read-hero").click();
  await expect(tid(page, "license")).toBeVisible();
  await snap(page, "reader");
  await tid(page, "keep-line").click();
  await tid(page, "keep-save").click();
  const done = tid(page, "day-done");
  await expect(done).toBeVisible();
  const text = await done.locator("blockquote").innerText();
  expect(text.length).toBeGreaterThan(2);
  await snap(page, "kept");
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), tid(page, "share-line").click()]);
  const png = fs.readFileSync(await file.path());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1350]);
  if (process.env.SHOTS_DIR) await file.saveAs(`${process.env.SHOTS_DIR}/card-${page.viewportSize()!.width}.png`);
  // Straight from the finished day: a real click proves the open dialog isn't still blocking the form.
  await tid(page, "save-first-line").click();
  await page.waitForURL(/signup/);
  await tid(page, "name").click();
  await page.goto("/");
  await expect(tid(page, "first-line")).toContainText(text);
  await tid(page, "first-line").getByRole("link").click();
  await tid(page, "name").fill("Reader");
  await tid(page, "handle").fill("reader");
  await tid(page, "email").fill("reader@example.com");
  await tid(page, "password").fill("synthetic-test-only-pass");
  await tid(page, "auth-submit").click();
  await expect(tid(page, "today-done")).toContainText(text.slice(0, 45));
  await page.reload();
  await expect(tid(page, "run")).toContainText("1 day");
  expect((await (await page.request.get("/api/today")).json()).today.kept).toBe(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("onegoodline:guest-line") ?? "null"))).toBeNull();
});

test("a library preview opens the original and accepts a pasted line", async ({ page }) => {
  await page.goto("/library");
  const card = tid(page, "feed-card").filter({ has: page.getByTestId("preview-label") }).first();
  const id = await card.getAttribute("data-essay-id");
  await card.getByRole("link").first().click();
  await expect(tid(page, "preview")).toBeVisible();
  await expect(tid(page, "read-original")).toHaveAttribute("target", "_blank");
  const { essay } = await (await page.request.get(`/api/essays/${id}`)).json();
  expect(essay.contentHtml).toBe("");
  await expect(tid(page, "read-original")).toHaveAttribute("href", essay.url);
  await snap(page, "preview");
  await tid(page, "keep-line").click();
  await expect(tid(page, "paste-input")).toBeFocused();
  await tid(page, "paste-input").fill("A line to remember from the original.");
  await tid(page, "paste-save").click();
  await expect(tid(page, "day-done")).toContainText("A line to remember");
  await tid(page, "day-done-close").click();
  await tid(page, "keep-line").click();
  await expect(page.getByRole("dialog", { name: "Make a free account" })).toBeVisible();
  await page.goto("/you");
  await tid(page, "feedback-input").fill("I would enjoy more short essays.");
  await tid(page, "feedback-send").click();
  await expect(page.getByText("Sent. Thank you.")).toBeVisible();
});

test("a visitor can see what this is, and what it stores", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("one good essay a day");
  await page.goto("/line");
  await expect(tid(page, "example-week")).toBeVisible();
  await snap(page, "line-visitor");
  await page.goto("/signup");
  await page.getByRole("link", { name: "What the site stores about you" }).click();
  await expect(page.getByRole("heading", { name: "Privacy" })).toBeVisible();
  await snap(page, "about");
  expect((await page.request.get("/forgot")).ok()).toBeTruthy();
  await page.goto("/forgot"); // no email service here, so it must not offer to send one
  await expect(page.getByRole("button", { name: "Email me a link" })).toHaveCount(0);
});

test("signing in with Google or GitHub goes to them, and only comes back here", async ({ page, request, baseURL }) => {
  for (const [id, host] of [["google", "accounts.google.com"], ["github", "github.com"]]) {
    await page.route(`https://${host}/**`, (r) => r.fulfill({ contentType: "text/html", body: "<h1>The other site</h1>" }));
    await page.goto("/signup?next=%2Fline");
    await tid(page, `with-${id}`).click();
    await expect(page.getByRole("heading", { name: "The other site" })).toBeVisible();
    const there = new URL(page.url());
    expect(there.host).toBe(host);
    expect(there.searchParams.get("redirect_uri")).toBe(`${baseURL}/api/auth/callback/${id}`);
    await page.goto(`/api/auth/callback/${id}?error=access_denied&state=${there.searchParams.get("state")}`);
    await expect(tid(page, "auth-problem")).toContainText("cancelled");
    expect(new URL(page.url()).searchParams.get("next")).toBe("/line");
  }
  for (const key of ["callbackURL", "errorCallbackURL", "newUserCallbackURL"]) {
    const res = await request.post("/api/auth/sign-in/social", { headers: { origin: baseURL! }, data: { provider: "google", callbackURL: "/", [key]: "https://elsewhere.example/" } });
    expect(res.status(), key).toBe(403);
  }
});

test("search takes what you type straight away", async ({ page }) => {
  await page.goto("/library");
  await expect(tid(page, "feed-card").first()).toBeVisible();
  await tid(page, "open-search").click();
  await page.keyboard.type("success");
  await expect(page.getByTestId("search-dialog").getByRole("searchbox")).toHaveValue("success");
});

test("dark mode survives signing up, and Today opens at the top", async ({ browser, baseURL }, info) => {
  const ctx = await browser.newContext({ baseURL, colorScheme: "dark", viewport: info.project.use.viewport! });
  const page = await ctx.newPage();
  await page.goto("/signup");
  for (const [k, v] of Object.entries({ name: "Night", handle: "night", email: "night@example.com", password: "synthetic-test-only-pass" })) await tid(page, k).fill(v);
  await tid(page, "auth-submit").click();
  await tid(page, "calibration-skip").click();
  await expect(tid(page, "hero")).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goto("/you");
  await expect(page.getByText("Nothing kept yet")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await ctx.close();
});
