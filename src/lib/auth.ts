import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { eq } from "drizzle-orm";
import { getDb, schema, one } from "@/db";
import { APP_NAME, publicUrl } from "@/lib/brand";
import { handleProblem, normalizeHandle, standInHandle } from "@/lib/handle";
import { IP_HEADERS, visitorIp } from "@/lib/ip";
import { loggable } from "@/lib/log";
import { config } from "@/lib/config";
import { sendPasswordReset } from "@/lib/email";
import { PROVIDER_IDS, type ProviderId } from "@/lib/providers";
import { takeToken } from "@/lib/rate-limit";

/** The keys for signing in with Google and GitHub. A site without them doesn't offer it. */
function providerKeys(id: ProviderId) {
  const clientId = process.env[`${id.toUpperCase()}_CLIENT_ID`]?.trim();
  const clientSecret = process.env[`${id.toUpperCase()}_CLIENT_SECRET`]?.trim();
  return clientId && clientSecret ? { clientId, clientSecret, mapProfileToUser: () => ({ handle: standInHandle() }) } : undefined;
}
export const signInProviders = (): ProviderId[] => PROVIDER_IDS.filter(providerKeys);

/** A flood of new accounts in one hour is never legitimate at this size, and one address can't use up everyone's share. */
function limitNewAccounts(headers: Headers | undefined): void {
  if (headers && !takeToken(`sign-up:${visitorIp(headers)}`, 20)) throw new APIError("TOO_MANY_REQUESTS", { code: "too_many_accounts", message: "Too many new accounts from here. Try again in a few minutes." });
  if (!takeToken("sign-up", 200)) throw new APIError("TOO_MANY_REQUESTS", { code: "too_many_accounts", message: "Too many new accounts right now. Try again in a few minutes." });
}

/** Google and GitHub are only asked who someone is, once. The keys they hand over could read more later, so none are kept. */
const withoutTokens = { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null };

/**
 * BETTER_AUTH_SECRET signs session cookies. If it is not set we generate one
 * on first boot and keep it next to the database, so a fresh clone works with
 * no configuration and sessions survive restarts.
 */
function resolveSecret(): string {
  const fromEnv = process.env.BETTER_AUTH_SECRET?.trim();
  if (fromEnv) return fromEnv;
  const file = path.join(/*turbopackIgnore: true*/ path.dirname(config.localDbDir), ".auth-secret");
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (existing.length >= 32) return existing;
  } catch {
    // first boot
  }
  const secret = crypto.randomBytes(32).toString("base64url");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

function createAuth() {
  const db = getDb();
  const [google, github] = [providerKeys("google"), providerKeys("github")];
  return betterAuth({
    appName: APP_NAME,
    secret: resolveSecret(),
    baseURL: publicUrl(),
    trustedOrigins: process.env.BETTER_AUTH_TRUSTED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean),
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: true,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      // Not awaited: the response time must not reveal whether the address has an account.
      sendResetPassword: async ({ user, url }) => void sendPasswordReset(user.email, user.name, url).catch((err) => console.error("[email]", err)),
    },
    socialProviders: {
      google: google && { ...google, prompt: "select_account" },
      github: github && { ...github, disableDefaultScope: true, scope: ["user:email"] },
    },
    account: {
      updateAccountOnSignIn: false,
      // A matching email alone never joins two accounts here, because sign-up doesn't check that an address is yours.
      // Someone signed in can connect either site themselves, whatever address they use there.
      accountLinking: { requireLocalEmailVerified: true, allowDifferentEmails: true },
    },
    session: { expiresIn: 60 * 60 * 24 * 60, updateAge: 60 * 60 * 24 },
    user: {
      // Deleting an account removes every row that belongs to it (foreign keys cascade from user).
      deleteUser: { enabled: true },
      additionalFields: {
        handle: { type: "string", required: true, input: true },
        bio: { type: "string", required: false, input: true },
        isPublicShelf: { type: "boolean", required: false, input: false, defaultValue: false },
      },
    },
    // Always on (better-auth only enables it in production by default).
    rateLimit: {
      enabled: true,
      window: 60,
      max: 30,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 60, max: 5 },
        "/sign-in/social": { window: 60, max: 10 },
        "/request-password-reset": { window: 60, max: 3 },
        "/change-password": { window: 60, max: 5 },
        "/delete-user": { window: 60, max: 5 },
        // A cheap read, not an attack surface. Limiting it logs readers out after a minute of browsing.
        "/get-session": false,
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-in/email") {
          // Backstop for the per-IP rule: guessing one account's password stays slow from any number of IPs.
          const email = String((ctx.body as { email?: unknown } | undefined)?.email ?? "").trim().toLowerCase().slice(0, 254);
          if (!takeToken(`sign-in:${email}`, 100)) throw new APIError("TOO_MANY_REQUESTS", { message: "Too many attempts for that email. Try again in a few minutes." });
        }
        if (ctx.path !== "/sign-up/email") return;
        // Optional small-group gate: with INVITE_CODE set, sign-up needs it (sent as a header).
        const code = process.env.INVITE_CODE?.trim();
        if (code) {
          const given = Buffer.from(ctx.headers?.get("x-invite-code")?.trim() ?? "");
          const expected = Buffer.from(code);
          if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
            throw new APIError("FORBIDDEN", { message: "That invite code isn’t right. Ask whoever runs this site for one." });
          }
        }
        limitNewAccounts(ctx.headers);
      }),
    },
    advanced: {
      cookiePrefix: "onegoodline",
      // Single-value client IP headers set by Fly's and Railway's (or nginx's) edge. X-Forwarded-For alone is
      // a chain behind those proxies, which better-auth rejects, putting every visitor in one shared bucket.
      ipAddress: { ipAddressHeaders: IP_HEADERS },
    },
    onAPIError: { throw: true, errorURL: "/signin" }, // the route answers and logs what goes wrong, without the values
    logger: { log: (level, message, ...rest) => console[level === "debug" ? "log" : level](`[auth] ${message}`, ...rest.map(loggable)) },
    databaseHooks: {
      session: { create: { before: async (s) => ({ data: { ...s, userAgent: s.userAgent?.slice(0, 200) } }) } },
      account: {
        create: { before: async (a) => ({ data: { ...a, ...withoutTokens } }) },
        update: { before: async (a) => ({ data: { ...a, ...withoutTokens } }) },
      },
      user: {
        create: {
          before: async (u, ctx) => {
            // Coming from Google or GitHub: the checks made for the sign-up form above.
            if (ctx && ctx.path !== "/sign-up/email") {
              if (process.env.INVITE_CODE?.trim()) throw new APIError("FORBIDDEN", { code: "invite_needed", message: "New accounts here need an invite code" });
              limitNewAccounts(ctx.headers);
            }
            const handle = normalizeHandle(String((u as { handle?: unknown }).handle ?? ""));
            const problem = handleProblem(handle);
            if (problem) throw new APIError("BAD_REQUEST", { message: problem });
            const taken = await one(getDb().select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.handle, handle)));
            if (taken) throw new APIError("BAD_REQUEST", { message: "That handle is taken" });
            const bio = (u as { bio?: unknown }).bio;
            return { data: { ...u, image: null, handle, name: String(u.name ?? "").trim().slice(0, 80) || handle, bio: typeof bio === "string" ? bio.slice(0, 160) : null } };
          },
        },
        update: {
          before: async (u) => {
            // Our answer is merged over the request, so a field is only dropped by naming it here.
            // Handles are permanent (shelf links must not break). Pictures are never shown and have no size limit.
            const patch = { ...u, handle: undefined, image: undefined } as Record<string, unknown>;
            if (typeof patch.bio === "string") patch.bio = patch.bio.slice(0, 160);
            if (typeof patch.name === "string") patch.name = patch.name.trim().slice(0, 80) || undefined;
            return { data: patch as typeof u };
          },
        },
      },
    },
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;
const g = globalThis as unknown as { __appAuth?: Auth };

/** Lazily constructed so nothing touches the database at build time. */
export function getAuth(): Auth {
  if (!g.__appAuth) g.__appAuth = createAuth();
  return g.__appAuth;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  handle: string;
  bio: string | null;
}

export async function getSessionUser(headers: Headers): Promise<SessionUser | null> {
  const session = await getAuth().api.getSession({ headers });
  if (!session?.user) return null;
  const u = session.user as typeof session.user & { handle?: string; bio?: string | null };
  return { id: u.id, name: u.name, email: u.email, handle: u.handle ?? "", bio: u.bio ?? null };
}
