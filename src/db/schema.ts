import { bigint, boolean, customType, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * Schema notes
 * - The corpus (sources, essays, essay_chunks) is shared by every account:
 *   one scrape and one embedding per essay, however many readers there are.
 * - Personal state is always scoped by user_id and cascades when the account goes.
 * - App timestamps are epoch milliseconds (bigint). Auth tables use timestamptz
 *   because better-auth reads and writes Date objects.
 * - Embeddings are raw little-endian Float32 bytes (384 dims = 1536 bytes). The
 *   ranker keeps them all in memory, so no vector extension is needed.
 * - Every table has row level security on with no policies. The app connects as the
 *   table owner, which bypasses it; Supabase's public REST API gets nothing.
 */
const bytea = customType<{ data: Buffer; driverData: Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (v) => Buffer.from(v),
});

/** JSON kept as text: drivers decode a jsonb string such as "5" back into the number 5. */
const jsonText = customType<{ data: unknown; driverData: string }>({
  dataType: () => "text",
  toDriver: (v) => JSON.stringify(v),
  fromDriver: (v) => JSON.parse(v),
});

const table = ((...args: Parameters<typeof pgTable>) => pgTable(...args).enableRLS()) as unknown as typeof pgTable;

/** Epoch milliseconds. */
const ms = (name: string) => bigint(name, { mode: "number" });

/* ───────────────────────────── auth (better-auth) ───────────────────────────── */

export const user = table("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  /** Public shelf address: /u/<handle>. Lowercase letters, digits, hyphen. */
  handle: text("handle").notNull().unique(),
  bio: text("bio"),
  /** Privacy-first: /u/<handle> renders only once the reader turns this on. */
  isPublicShelf: boolean("is_public_shelf").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

export const session = table(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = table(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = table(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/* ───────────────────────────── shared corpus ───────────────────────────── */

export type SourceKind = "rss" | "sitemap" | "manual";
export type SourceStatus = "active" | "error" | "pruned";
export type SourcePreference = "neutral" | "boost" | "mute";

export interface SourceConfig {
  /** Override the global 350-word quality gate for news-heavy sources. */
  minWords?: number;
  /** Max essays taken per sync. */
  maxItems?: number;
  /** Sitemap sources: only URLs matching this regex are considered. */
  include?: string;
  /** Sitemap sources: newest first, or an even spread across the archive. */
  sample?: "recent" | "spread";
  /** Used when domain is "auto" and classification is unsure. */
  fallbackDomain?: string;
}

export interface SyncStats {
  seen: number;
  added: number;
  skipped: number;
  rejected: Record<string, number>;
  errors: number;
  ms: number;
}

export const sources = table(
  "sources",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    name: text("name").notNull(),
    author: text("author"),
    siteUrl: text("site_url"),
    /** Feed or sitemap URL. Manual sources use "manual:<host>". */
    feedUrl: text("feed_url").notNull(),
    kind: text("kind").$type<SourceKind>().notNull().default("rss"),
    /** A DomainKey, or "auto" for per-essay classification. */
    domain: text("domain").notNull(),
    config: jsonb("config").$type<SourceConfig>(),
    status: text("status").$type<SourceStatus>().notNull().default("active"),
    isSeed: boolean("is_seed").notNull().default(false),
    addedByUserId: text("added_by_user_id").references(() => user.id, { onDelete: "set null" }),
    lastSyncedAt: ms("last_synced_at"),
    lastError: text("last_error"),
    lastStats: jsonb("last_stats").$type<SyncStats>(),
    createdAt: ms("created_at").notNull(),
  },
  (t) => [uniqueIndex("sources_feed_url_uq").on(t.feedUrl), index("sources_status_idx").on(t.status)],
);

export const essays = table(
  "essays",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    sourceId: integer("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    /** Canonical URL with tracking parameters removed. */
    url: text("url").notNull(),
    /** Normalised URL used for de-duplication (no scheme, no www, no trailing slash). */
    urlKey: text("url_key").notNull(),
    title: text("title").notNull(),
    normTitle: text("norm_title").notNull(),
    author: text("author"),
    excerpt: text("excerpt").notNull(),
    contentHtml: text("content_html").notNull(),
    contentText: text("content_text").notNull(),
    wordCount: integer("word_count").notNull(),
    readMinutes: integer("read_minutes").notNull(),
    domain: text("domain").notNull(),
    /** "source" when inherited from the source, "knn" when classified per essay. */
    domainMethod: text("domain_method").notNull().default("source"),
    publishedAt: ms("published_at"),
    ingestedAt: ms("ingested_at").notNull(),
    embedding: bytea("embedding").notNull(),
    embeddingModel: text("embedding_model").notNull(),
    contentHash: text("content_hash").notNull(),
  },
  (t) => [
    uniqueIndex("essays_url_key_uq").on(t.urlKey),
    index("essays_norm_title_idx").on(t.normTitle),
    index("essays_source_idx").on(t.sourceId),
    index("essays_read_minutes_idx").on(t.readMinutes),
    index("essays_domain_idx").on(t.domain),
  ],
);

/** Passage-level embeddings: power "this connects to that paragraph" collisions. */
export const essayChunks = table(
  "essay_chunks",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    essayId: integer("essay_id")
      .notNull()
      .references(() => essays.id, { onDelete: "cascade" }),
    idx: integer("idx").notNull(),
    blockStart: integer("block_start").notNull(),
    blockEnd: integer("block_end").notNull(),
    text: text("text").notNull(),
    embedding: bytea("embedding").notNull(),
  },
  (t) => [uniqueIndex("essay_chunks_essay_idx_uq").on(t.essayId, t.idx)],
);

/** Items the quality gate turned away, so syncs don't refetch them every time. */
export const skippedItems = table(
  "skipped_items",
  {
    urlKey: text("url_key").primaryKey(),
    sourceId: integer("source_id").references(() => sources.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    title: text("title"),
    reason: text("reason").notNull(),
    checkedAt: ms("checked_at").notNull(),
  },
  (t) => [index("skipped_items_source_idx").on(t.sourceId)],
);

export const syncRuns = table(
  "sync_runs",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    trigger: text("trigger").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    status: text("status").$type<"running" | "done" | "error">().notNull(),
    startedAt: ms("started_at").notNull(),
    finishedAt: ms("finished_at"),
    sourcesTotal: integer("sources_total").notNull().default(0),
    sourcesDone: integer("sources_done").notNull().default(0),
    added: integer("added").notNull().default(0),
    rejected: integer("rejected").notNull().default(0),
    errors: integer("errors").notNull().default(0),
    message: text("message"),
  },
  (t) => [index("sync_runs_started_idx").on(t.startedAt)],
);

/* ───────────────────────────── personal state (per user) ───────────────────────────── */

export type Reaction = "forgettable" | "worth" | "sparked";

/** One row per (user, essay) the reader has touched: opened, saved, picked, rated or bailed. */
export const interactions = table(
  "interactions",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    essayId: integer("essay_id")
      .notNull()
      .references(() => essays.id, { onDelete: "cascade" }),
    activeSeconds: integer("active_seconds").notNull().default(0),
    /** Furthest depth reached by continuous scrolling, 0..1. */
    maxScroll: doublePrecision("max_scroll").notNull().default(0),
    /** Resume position: block index (data-b) and fraction through that block. */
    anchorBlock: integer("anchor_block"),
    anchorOffset: doublePrecision("anchor_offset"),
    /** -1 bail, -0.5 forgettable, 1 worth reading, 2.5 sparked. */
    rating: doublePrecision("rating"),
    reaction: text("reaction").$type<Reaction>(),
    bailed: boolean("bailed").notNull().default(false),
    saved: boolean("saved").notNull().default(false),
    /** Picked during the first-run calibration. */
    calibrated: boolean("calibrated").notNull().default(false),
    /** Sparked essays the reader chose to show on their public shelf. */
    isPublic: boolean("is_public").notNull().default(false),
    openedAt: ms("opened_at"),
    lastActiveAt: ms("last_active_at"),
    finishedAt: ms("finished_at"),
    ratedAt: ms("rated_at"),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("interactions_user_essay_uq").on(t.userId, t.essayId),
    index("interactions_user_updated_idx").on(t.userId, t.updatedAt),
    index("interactions_public_idx").on(t.userId, t.isPublic),
  ],
);

export const highlights = table(
  "highlights",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    essayId: integer("essay_id")
      .notNull()
      .references(() => essays.id, { onDelete: "cascade" }),
    quote: text("quote").notNull(),
    note: text("note"),
    /** Character offsets into the article's text content. */
    startOffset: integer("start_offset").notNull(),
    endOffset: integer("end_offset").notNull(),
    prefix: text("prefix").notNull().default(""),
    suffix: text("suffix").notNull().default(""),
    embedding: bytea("embedding").notNull(),
    embeddingModel: text("embedding_model").notNull(),
    /** Spaced resurfacing: when this comes back on Home, and how many times it has. Null once let go. */
    resurfaceAt: ms("resurface_at"),
    resurfaceStep: integer("resurface_step").notNull().default(0),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [index("highlights_user_essay_idx").on(t.userId, t.essayId), index("highlights_user_created_idx").on(t.userId, t.createdAt)],
);

/** What the model returns for a book, after validation. Shown only under an "AI-written" label. */
export interface BriefContent {
  confidence: "high" | "medium" | "low";
  oneLine: string;
  argument: string;
  ideas: Array<{ title: string; body: string; example: string }>;
  forYou: string[];
  critics: string;
  readInstead: string;
  questions: string[];
}

/** Opt-in AI book briefs: private to the reader who asked, shaped by what they said they wanted. */
export const briefs = table(
  "briefs",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Open Library work key: proof that the book exists. */
    bookKey: text("book_key").notNull(),
    title: text("title").notNull(),
    author: text("author").notNull(),
    year: integer("year"),
    coverId: integer("cover_id"),
    goal: text("goal").notNull().default(""),
    status: text("status").$type<"writing" | "ready" | "failed">().notNull().default("writing"),
    content: jsonb("content").$type<BriefContent>(),
    model: text("model").notNull(),
    createdAt: ms("created_at").notNull(),
  },
  (t) => [index("briefs_user_created_idx").on(t.userId, t.createdAt)],
);

export type NoteKind = "spark" | "note";

export const notes = table(
  "notes",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    essayId: integer("essay_id").references(() => essays.id, { onDelete: "set null" }),
    /** Set when the thought was written under an AI book brief instead of an essay. */
    briefId: integer("brief_id").references(() => briefs.id, { onDelete: "set null" }),
    kind: text("kind").$type<NoteKind>().notNull().default("spark"),
    body: text("body").notNull(),
    isPublic: boolean("is_public").notNull().default(false),
    embedding: bytea("embedding").notNull(),
    embeddingModel: text("embedding_model").notNull(),
    /** Spaced resurfacing: when this comes back on Home, and how many times it has. Null once let go. */
    resurfaceAt: ms("resurface_at"),
    resurfaceStep: integer("resurface_step").notNull().default(0),
    createdAt: ms("created_at").notNull(),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [
    index("notes_user_essay_idx").on(t.userId, t.essayId),
    index("notes_user_created_idx").on(t.userId, t.createdAt),
    index("notes_public_idx").on(t.userId, t.isPublic),
  ],
);

export const userSettings = table(
  "user_settings",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonText("value").notNull(),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

export const userSourcePrefs = table(
  "user_source_prefs",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sourceId: integer("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    preference: text("preference").$type<SourcePreference>().notNull(),
    updatedAt: ms("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.sourceId] })],
);

/* ───────────────────────────── one line a day ───────────────────────────── */

/** One row per day a reader kept a line. Runs and rest days are worked out from these (lib/streak.ts). */
export const days = table(
  "days",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD on the reader's own clock. */
    day: text("day").notNull(),
    essayId: integer("essay_id").references(() => essays.id, { onDelete: "set null" }),
    /** The line that closed the day: something highlighted, or something they wrote. */
    highlightId: integer("highlight_id").references(() => highlights.id, { onDelete: "set null" }),
    noteId: integer("note_id").references(() => notes.id, { onDelete: "set null" }),
    createdAt: ms("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/** A browser or Home Screen app that agreed to notifications. */
export const pushSubscriptions = table(
  "push_subscriptions",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: ms("created_at").notNull(),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint), index("push_subscriptions_user_idx").on(t.userId)],
);

export type NudgeKind = "morning" | "evening" | "sunday";

/** What was sent and when. The key makes sure nobody gets the same nudge twice. */
export const nudges = table(
  "nudges",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    kind: text("kind").$type<NudgeKind>().notNull(),
    sentAt: ms("sent_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day, t.kind] })],
);

/** Lets the phone widget read one reader's day, and nothing else. Only a hash of the key is kept. */
export const widgetKeys = table("widget_keys", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  keyHash: text("key_hash").notNull().unique(),
  createdAt: ms("created_at").notNull(),
});

/** What visitors tell whoever runs the site. */
export const feedback = table("feedback", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  body: text("body").notNull(),
  createdAt: ms("created_at").notNull(),
});

export type User = typeof user.$inferSelect;
export type Source = typeof sources.$inferSelect;
export type Essay = typeof essays.$inferSelect;
export type Interaction = typeof interactions.$inferSelect;
export type Highlight = typeof highlights.$inferSelect;
export type Note = typeof notes.$inferSelect;
export type Brief = typeof briefs.$inferSelect;
