import path from "node:path";

/**
 * Runtime configuration, read once from the environment.
 * Every value has a working default so the app runs with no .env file.
 */
function env(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}

const root = process.cwd();

export const config = {
  /** Postgres connection string (Supabase's "Session pooler" one). Unset: an embedded Postgres in localDbDir. */
  databaseUrl: env("DATABASE_URL"),
  // Supabase's session pooler takes 15 connections in all: the site (twice over during a deploy), the daily job and your own computer share them.
  dbPool: Number(env("DATABASE_POOL_MAX") ?? 4),
  localDbDir: path.resolve(/*turbopackIgnore: true*/ root, env("LOCAL_DB_DIR") ?? "data/pg"),
  migrationsDir: path.resolve(/*turbopackIgnore: true*/ root, "drizzle"),

  embeddings: {
    /** "local" (default, no key needed) or "openai" (any OpenAI-compatible endpoint). */
    provider: (env("EMBEDDINGS_PROVIDER") ?? "local") as "local" | "openai",
    localModel: env("LOCAL_EMBEDDINGS_MODEL") ?? "Xenova/all-MiniLM-L6-v2",
    modelCacheDir: path.resolve(/*turbopackIgnore: true*/ root, env("MODEL_CACHE_DIR") ?? ".cache/models"),
    /** Set to "1" to forbid model downloads (air-gapped hosts with a pre-filled cache). */
    offline: env("MODEL_OFFLINE") === "1",
    openaiKey: env("OPENAI_API_KEY"),
    openaiModel: env("OPENAI_EMBEDDINGS_MODEL") ?? "text-embedding-3-small",
    openaiBaseUrl: env("OPENAI_BASE_URL") ?? "https://api.openai.com/v1",
    /** Passages embedded at once. Fewer is slower but needs much less memory. */
    batch: Math.max(1, Number(env("EMBED_BATCH") ?? 16)),
    dims: 384,
  },

  ai: {
    /** Book briefs are offered only when the server has a Claude key (AI_BOOKS=1 for other sign-in methods). */
    enabled: !!env("ANTHROPIC_API_KEY") || env("AI_BOOKS") === "1",
    model: env("AI_MODEL") ?? "claude-opus-5-6",
    perReaderPerDay: Number(env("AI_BRIEFS_PER_READER") ?? 5),
    perSitePerDay: Number(env("AI_BRIEFS_PER_DAY") ?? 50),
  },

  email: {
    /** Password resets go out through Resend. Without a key the "forgot password" link is hidden. */
    resendKey: env("RESEND_API_KEY"),
    from: env("EMAIL_FROM"),
  },

  push: {
    /** Web push keys from `npm run push-keys`. Without both, notifications are hidden. */
    publicKey: env("VAPID_PUBLIC_KEY"),
    privateKey: env("VAPID_PRIVATE_KEY"),
  },

  ingest: {
    userAgent:
      env("USER_AGENT") ??
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 OneGoodLine/1.0",
    timeoutMs: Number(env("FETCH_TIMEOUT_MS") ?? 25_000),
    /** Essays shorter than this never enter the corpus. */
    minWords: 350,
    /** Sources read at once during a sync. */
    concurrency: Math.max(1, Number(env("SYNC_CONCURRENCY") ?? 3)),
    /** New essays taken per source per sync. */
    maxNewPerSource: Number(env("MAX_NEW_PER_SOURCE") ?? 8),
  },
} as const;

export type AppConfig = typeof config;
