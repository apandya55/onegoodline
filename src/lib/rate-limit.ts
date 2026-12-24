import { HttpError } from "@/lib/errors";

interface Bucket {
  tokens: number;
  at: number;
  perHour: number;
}

const MAX_BUCKETS = 5_000;
const buckets = new Map<string, Bucket>();

function refill(b: Bucket, now: number): void {
  b.tokens = Math.min(b.perHour, b.tokens + ((now - b.at) / 3_600_000) * b.perHour);
  b.at = now;
}

/** Token bucket, refilled continuously. Returns false when the key has run out. */
export function takeToken(key: string, perHour: number, now = Date.now()): boolean {
  const b = buckets.get(key) ?? { tokens: perHour, at: now, perHour };
  refill(b, now);
  if (b.tokens < 1) {
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(key, b);
  if (buckets.size > MAX_BUCKETS) {
    // Keys can come from request bodies (sign-in emails), so forget any bucket that has refilled.
    for (const [k, other] of buckets) {
      refill(other, now);
      if (other.tokens >= other.perHour) buckets.delete(k);
    }
  }
  return true;
}

/** Throws 429 once `key` has used up its hourly allowance. */
export function rateLimit(key: string, perHour: number): void {
  if (!takeToken(key, perHour)) throw new HttpError(429, "Slow down a little: try again in a few minutes");
}
