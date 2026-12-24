import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, vi } from "vitest";

// Each test file runs against its own copy of the real seeded corpus, with no readers in it.
const fixture = path.resolve("data/fixture");
if (!fs.existsSync(fixture)) throw new Error("data/fixture missing: run `npm run test:fixture` first");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reader-test-"));
fs.cpSync(fixture, path.join(dir, "pg"), { recursive: true });
process.env.LOCAL_DB_DIR = path.join(dir, "pg");
process.env.DATABASE_URL = "";
process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-0123";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
// Never sent anywhere: the suite that tests nudges replaces the push client.
process.env.VAPID_PUBLIC_KEY = "test-public";
process.env.VAPID_PRIVATE_KEY = "test-private";
// Never used for a real call: the one suite that asks for a brief replaces the Claude client.
process.env.ANTHROPIC_API_KEY = "test-key";
process.env.AI_BRIEFS_PER_READER = "2";

// Route handlers call next/server's connection(); outside a Next request it is a no-op.
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), connection: async () => undefined }));

const { openDb, closeDb } = await import("@/db");
await openDb();
afterAll(async () => {
  await closeDb();
  fs.rmSync(dir, { recursive: true, force: true });
});
