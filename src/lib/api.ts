import { connection } from "next/server";
import { ZodError } from "zod";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { forbidden, HttpError, notFound, unauthorized } from "@/lib/errors";
import { BlockedUrlError } from "@/lib/ingest/ssrf";
import { visitorIp } from "@/lib/ip";
import { loggable } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { timeZoneFromCookies } from "@/lib/tz";

export { forbidden, HttpError, notFound, unauthorized, rateLimit };

export function json(data: unknown, init: ResponseInit = {}): Response {
  return Response.json(data, { ...init, headers: { "cache-control": "no-store", ...(init.headers ?? {}) } });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return json({ error: err.message }, { status: err.status });
  if (err instanceof ZodError) return json({ error: "Invalid request", issues: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  if (err instanceof BlockedUrlError) return json({ error: err.message }, { status: 400 });
  if (err instanceof SyntaxError) return json({ error: "Malformed JSON body" }, { status: 400 });
  // A number or character Postgres has no room for came from the request, so it isn't our fault.
  if (["22003", "22021"].includes((err as { cause?: { code?: string } }).cause?.code ?? "")) return json({ error: "Invalid request" }, { status: 400 });
  console.error(loggable(err));
  return json({ error: "Something went wrong on our side" }, { status: 500 });
}

/** The largest honest request is a guest's whole history, about 40 KB. */
const MAX_BODY = 128 * 1024;

/** Reads the body here, so a huge one is dropped at the limit whether or not it admits its length. */
export async function limitBody(req: Request): Promise<Request> {
  if (!req.body) return req;
  const parts: Uint8Array[] = [];
  let size = 0;
  if (Number(req.headers.get("content-length")) > MAX_BODY) throw new HttpError(413, "That is too much to send at once");
  for await (const part of req.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.byteLength;
    if (size > MAX_BODY) throw new HttpError(413, "That is too much to send at once");
    parts.push(part);
  }
  return new Request(req.url, { method: req.method, headers: req.headers, body: Buffer.concat(parts) });
}

/** Calls an hour for one reader, or for all the guests at one address. An active reader makes about 500. */
const PER_HOUR = 3000;

interface Ctx<P> {
  req: Request;
  params: P;
  /** The signed-in reader, or null for guests. */
  user: SessionUser | null;
  /** Who to count against an allowance: the account, or a guest's address. */
  who: string;
  /** The reader's time zone, or null when the browser hasn't told us yet. */
  tz: string | null;
}

/**
 * Route wrapper: waits for a real request (Cache Components would otherwise
 * prerender synchronous SQLite reads at build time), resolves the session,
 * maps errors to JSON responses, and holds everyone to one body size and one allowance.
 */
export function route<P = Record<string, never>>(fn: (ctx: Ctx<P>) => Promise<Response> | Response, { limited = true } = {}) {
  return async (req: Request, segment?: { params: Promise<P> }) => {
    // Outside the try: during prerender this intentionally never resolves, and must not be caught.
    await connection();
    try {
      const params = segment?.params ? await segment.params : ({} as P);
      const user = await getSessionUser(req.headers);
      const who = user?.id ?? visitorIp(req.headers);
      if (limited) rateLimit(`all:${who}`, PER_HOUR);
      return await fn({ req: await limitBody(req), params, user, who, tz: timeZoneFromCookies(req.headers.get("cookie")) });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/** Throws 401 for guests. */
export function requireUser(user: SessionUser | null): SessionUser {
  if (!user) throw unauthorized();
  return user;
}

/** Throws 403 unless the row belongs to the reader. */
export function assertOwner(user: SessionUser, ownerId: string): void {
  if (ownerId !== user.id) throw forbidden();
}

export function intParam(value: string | undefined, name = "id"): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) throw new HttpError(400, `Invalid ${name}`);
  return n;
}
