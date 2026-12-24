import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const runSync = vi.fn(async () => ({}));
vi.mock("@/lib/ingest/pipeline", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/ingest/pipeline")>()), runSync }));

const { POST } = await import("@/app/api/cron/sync/route");
const call = (headers: Record<string, string> = {}) => POST(new Request("http://localhost:3000/api/cron/sync", { method: "POST", headers }));

describe("/api/cron/sync", () => {
  beforeAll(() => {
    process.env.CRON_SECRET = "s3cret-value-for-tests";
  });
  afterAll(() => {
    delete process.env.CRON_SECRET;
  });

  it("rejects a missing or wrong secret with 401 and never syncs", async () => {
    expect((await call()).status).toBe(401);
    expect((await call({ authorization: "Bearer nope" })).status).toBe(401);
    expect((await call({ authorization: "Bearer s3cret-value-for-test" })).status).toBe(401);
    expect(runSync).not.toHaveBeenCalled();
  });

  it("is disabled entirely when CRON_SECRET is unset", async () => {
    const saved = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    expect((await call({ authorization: "Bearer " })).status).toBe(401);
    process.env.CRON_SECRET = saved;
  });

  it("starts a background sync with the right secret", async () => {
    const r = await call({ authorization: "Bearer s3cret-value-for-tests" });
    expect(r.status).toBe(202);
    expect((await r.json()).started).toBe(true);
    expect(runSync).toHaveBeenCalledWith({ trigger: "cron" });
  });
});
