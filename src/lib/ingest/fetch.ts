import { Agent, fetch as undiciFetch, type Response } from "undici";
import { config } from "@/lib/config";
import { assertPublicUrl, guardedLookup } from "./ssrf";
import { hostOf } from "./url";

// Every socket resolves through the SSRF guard, so the connected address is the checked one.
const dispatcher = new Agent({
  connect: { lookup: guardedLookup as never, timeout: 15_000 },
  headersTimeout: 20_000,
  bodyTimeout: 30_000,
});
const MAX_REDIRECTS = 5;

export interface FetchResult {
  ok: boolean;
  status: number;
  /** Final URL after redirects. */
  url: string;
  contentType: string;
  text: string;
}

/** Hard cap on any page, and on any feed a reader adds. Larger responses are aborted mid-stream. */
export const PAGE_MAX_BYTES = 5 * 1024 * 1024;
const PER_HOST = 2;

// Politeness: at most two requests in flight per host.
const inflight = new Map<string, number>();
const waiters = new Map<string, Array<() => void>>();

async function acquire(host: string): Promise<void> {
  if ((inflight.get(host) ?? 0) < PER_HOST) {
    inflight.set(host, (inflight.get(host) ?? 0) + 1);
    return;
  }
  await new Promise<void>((resolve) => {
    const queue = waiters.get(host) ?? [];
    queue.push(resolve);
    waiters.set(host, queue);
  });
  inflight.set(host, (inflight.get(host) ?? 0) + 1);
}

function release(host: string): void {
  inflight.set(host, Math.max(0, (inflight.get(host) ?? 1) - 1));
  const next = waiters.get(host)?.shift();
  if (next) next();
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("response too large");
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    buf.set(c, offset);
    offset += c.byteLength;
  }
  const charset = /charset=([^;]+)/i.exec(res.headers.get("content-type") ?? "")?.[1]?.trim().toLowerCase();
  try {
    return new TextDecoder(charset && charset !== "utf8" ? charset : "utf-8").decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

/** Follow redirects by hand so every hop is re-checked against the SSRF guard. */
async function fetchFollowing(url: string, opts: { accept?: string; timeoutMs?: number }): Promise<Response> {
  let current = url;
  const signal = AbortSignal.timeout(opts.timeoutMs ?? config.ingest.timeoutMs);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertPublicUrl(current);
    const res = await undiciFetch(current, {
      redirect: "manual",
      signal,
      dispatcher,
      headers: {
        "user-agent": config.ingest.userAgent,
        accept: opts.accept ?? "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "en-US,en;q=0.9",
      },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      await res.body?.cancel();
      current = new URL(res.headers.get("location") as string, current).toString();
      continue;
    }
    Object.defineProperty(res, "finalUrl", { value: current });
    return res;
  }
  throw new Error("Too many redirects");
}

export async function fetchText(
  url: string,
  opts: { accept?: string; timeoutMs?: number; retries?: number; maxBytes?: number } = {},
): Promise<FetchResult> {
  const host = hostOf(url);
  const retries = opts.retries ?? 1;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await acquire(host);
    try {
      const res = await fetchFollowing(url, opts);
      const text = await readCapped(res, opts.maxBytes ?? PAGE_MAX_BYTES);
      const result: FetchResult = {
        ok: res.ok,
        status: res.status,
        url: (res as unknown as { finalUrl?: string }).finalUrl ?? url,
        contentType: res.headers.get("content-type") ?? "",
        text,
      };
      if (res.status >= 500 && attempt < retries) {
        lastError = new Error(`HTTP ${res.status}`);
        continue;
      }
      return result;
    } catch (err) {
      lastError = err;
      if (err instanceof Error && (err.name === "BlockedUrlError" || (err.cause as { code?: string } | undefined)?.code === "EBLOCKED")) {
        throw err.name === "BlockedUrlError" ? err : (err.cause as Error);
      }
    } finally {
      release(host);
    }
    await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
