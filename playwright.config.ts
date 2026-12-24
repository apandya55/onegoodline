import { defineConfig } from "@playwright/test";

const isPublic = process.env.PUBLIC_E2E === "1";
const server = (name: string, port: number) => ({
  command: `node e2e/prepare-db.mjs data/e2e-${name}${isPublic ? " data/fixture-public" : ""} && npm run start -- -p ${port}`,
  url: `http://localhost:${port}/api/recommendations?window=any`,
  reuseExistingServer: false,
  timeout: 120_000,
  env: {
    LOCAL_DB_DIR: `data/e2e-${name}`,
    DATABASE_URL: "",
    FULL_TEXT: isPublic ? "licensed" : "",
    OWNER_USER_ID: "",
    INVITE_CODE: "",
    // Enough to show the buttons. The test stops at the door of the other site.
    GOOGLE_CLIENT_ID: "e2e",
    GOOGLE_CLIENT_SECRET: "e2e",
    GITHUB_CLIENT_ID: "e2e",
    GITHUB_CLIENT_SECRET: "e2e",
    USER_AGENT: "Reading test client",
    AUTO_SEED: "0",
    SYNC_INTERVAL_MIN: "0",
    BETTER_AUTH_URL: `http://localhost:${port}`,
    // Enough to show the notification settings. No test subscribes, so nothing is ever sent.
    VAPID_PUBLIC_KEY: "e2e-public",
    VAPID_PRIVATE_KEY: "e2e-private",
    BETTER_AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-012345",
  },
});

export default defineConfig({
  testDir: "e2e",
  testMatch: isPublic ? "**/public.spec.ts" : "**/app.spec.ts",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 2,
  reporter: [["list"]],
  use: { trace: "retain-on-failure", acceptDownloads: true },
  projects: [
    { name: "mobile", use: { baseURL: "http://localhost:3101", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    { name: "desktop", use: { baseURL: "http://localhost:3102", viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [server("mobile", 3101), server("desktop", 3102)],
});
