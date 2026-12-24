import { and, eq } from "drizzle-orm";
import { sendNotification } from "web-push";
import { getDb, schema } from "@/db";
import { siteUrl } from "@/lib/brand";
import { config } from "@/lib/config";
import { HttpError } from "@/lib/errors";

export const pushAvailable = (): boolean => !!config.push.publicKey && !!config.push.privateKey;

/** The browsers' own push services. Subscriptions come from the client, so nothing else may be posted to. */
const SERVICES = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

export function isPushService(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && u.port === "" && !u.username && SERVICES.some((s) => s.test(u.hostname));
  } catch {
    return false;
  }
}

export interface PushMessage {
  title: string;
  body: string;
  /** Path to open. */
  url: string;
  /** A newer message with the same tag replaces the older one. */
  tag: string;
}

const MAX_DEVICES = 10;

export async function subscribe(userId: string, sub: { endpoint: string; p256dh: string; auth: string }): Promise<void> {
  if (!pushAvailable()) throw new HttpError(404, "Notifications are not set up on this site");
  if (!isPushService(sub.endpoint)) throw new HttpError(400, "That is not a browser push address");
  const t = schema.pushSubscriptions;
  const have = await getDb().select({ endpoint: t.endpoint }).from(t).where(eq(t.userId, userId));
  if (have.length >= MAX_DEVICES && !have.some((h) => h.endpoint === sub.endpoint)) throw new HttpError(400, "Too many devices. Turn notifications off on one you no longer use.");
  // One browser, one reader: signing in as someone else moves the subscription.
  await getDb()
    .insert(t)
    .values({ userId, ...sub, createdAt: Date.now() })
    .onConflictDoUpdate({ target: t.endpoint, set: { userId, p256dh: sub.p256dh, auth: sub.auth } });
}

export async function unsubscribe(userId: string, endpoint: string): Promise<void> {
  const t = schema.pushSubscriptions;
  await getDb().delete(t).where(and(eq(t.userId, userId), eq(t.endpoint, endpoint)));
}

/** Who is sending, for the push service. It has to be an https address, which a copy on someone's own computer doesn't have. */
export function sender(site = siteUrl()) {
  return { subject: site.startsWith("https://") ? site : "https://onegoodline.invalid", publicKey: config.push.publicKey!, privateKey: config.push.privateKey! };
}

/**
 * Sends to every device this reader turned on. Returns how many accepted it, and forgets the ones that are gone.
 * A phone that is off gets it for `ttl` seconds, four hours at most: a morning nudge that turns up at night is worse than none.
 */
export async function pushTo(userId: string, message: PushMessage, ttl = 4 * 3600): Promise<number> {
  if (!pushAvailable()) return 0;
  const t = schema.pushSubscriptions;
  const subs = await getDb().select().from(t).where(eq(t.userId, userId));
  const vapidDetails = sender();
  let sent = 0;
  for (const s of subs) {
    try {
      await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(message), { vapidDetails, TTL: ttl, timeout: 10_000 });
      sent++;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await getDb().delete(t).where(eq(t.id, s.id));
      else console.error(`[onegoodline] push failed (${status ?? "no answer"})`);
    }
  }
  return sent;
}
