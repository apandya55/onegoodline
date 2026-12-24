/**
 * Latency of /api/recommendations against a running server, for a guest and for a
 * reader with real taste history. Usage: BASE_URL=http://localhost:3000 npm run bench
 * It signs up a test account, so it wants --live to run against a site or database elsewhere.
 */
import { liveDatabase, refuseLive } from "./guard";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const N = Number(process.env.BENCH_N ?? 200);

async function signUp(): Promise<string> {
  const handle = `bench-${Date.now().toString(36)}`;
  const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({ email: `${handle}@example.com`, password: "bench-password-123", name: "Bench", handle }),
  });
  if (!res.ok) throw new Error(`sign-up failed: ${res.status} ${await res.text()}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

function stats(ms: number[]) {
  const s = [...ms].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: s[s.length - 1] };
}

async function time(url: string, cookie?: string): Promise<number> {
  const t0 = performance.now();
  const res = await fetch(url, { headers: cookie ? { cookie } : {} });
  await res.arrayBuffer();
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return performance.now() - t0;
}

async function main() {
  refuseLive("signs up a test account", liveDatabase() || !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/.test(BASE));
  const cookie = await signUp();
  const slate = (await (await fetch(`${BASE}/api/recommendations?window=any&limit=10`, { headers: { cookie } })).json()) as { items: { id: number }[] };
  const reactions = ["sparked", "worth", "forgettable", "worth", "sparked"];
  for (const [i, item] of slate.items.slice(0, 5).entries()) {
    await fetch(`${BASE}/api/interactions`, { method: "POST", headers: { cookie, "content-type": "application/json", origin: BASE }, body: JSON.stringify({ action: "react", essayId: item.id, reaction: reactions[i] }) });
  }
  await fetch(`${BASE}/api/interactions`, { method: "POST", headers: { cookie, "content-type": "application/json", origin: BASE }, body: JSON.stringify({ action: "bail", essayId: slate.items[6].id }) });

  const windows = ["5", "10", "20", "any"];
  for (let i = 0; i < 10; i++) await time(`${BASE}/api/recommendations?window=any`, cookie); // warm-up
  const results: Record<string, number[]> = { guest: [], reader: [] };
  for (let i = 0; i < N; i++) {
    const w = windows[i % windows.length];
    results.guest.push(await time(`${BASE}/api/recommendations?window=${w}&limit=10`));
    results.reader.push(await time(`${BASE}/api/recommendations?window=${w}&limit=10`, cookie));
  }
  const all = [...results.guest, ...results.reader];
  for (const [k, v] of Object.entries({ ...results, all })) {
    const s = stats(v);
    console.log(`${k.padEnd(7)} n=${v.length}  p50 ${s.p50.toFixed(1)} ms  p95 ${s.p95.toFixed(1)} ms  p99 ${s.p99.toFixed(1)} ms  max ${s.max.toFixed(1)} ms`);
  }
  const p95 = stats(all).p95;
  console.log(p95 < 150 ? `PASS p95 ${p95.toFixed(1)} ms < 150 ms` : `FAIL p95 ${p95.toFixed(1)} ms ≥ 150 ms`);
  process.exit(p95 < 150 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
