import fs from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { config } from "@/lib/config";
import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;

interface Handle {
  db: Db;
  close: () => Promise<void>;
}

// Survives Next.js dev hot reloads: one pool per process.
const g = globalThis as unknown as { __db?: Handle; __dbOpening?: Promise<Handle> };

/** Whether a connection string points at this computer. */
export const isLocalUrl = (url: string) => /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);

/** Postgres (Supabase, or any other) over the network. */
async function openServer(url: string): Promise<Handle> {
  // prepare: false works with Supabase's pooler in both session and transaction mode.
  const client = postgres(url, { max: config.dbPool, prepare: false, ssl: isLocalUrl(url) ? false : "require", idle_timeout: 30, connect_timeout: 15, onnotice: () => undefined });
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: config.migrationsDir });
  return { db, close: () => client.end({ timeout: 5 }) };
}

/** No DATABASE_URL: the same Postgres, embedded in this process and stored in a local folder. */
async function openEmbedded(dir: string): Promise<Handle> {
  const [{ PGlite: Engine }, { drizzle: wrap }, { migrate: run }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
    import("drizzle-orm/pglite/migrator"),
  ]);
  fs.mkdirSync(dir, { recursive: true });
  const client: PGlite = new Engine(dir);
  const db = wrap(client, { schema });
  await run(db, { migrationsFolder: config.migrationsDir });
  return { db: db as unknown as Db, close: () => client.close() };
}

/** Connects and applies migrations. Awaited once at server start, and first thing in every script. */
export async function openDb(): Promise<Db> {
  if (g.__db) return g.__db.db;
  // On a server whose disk is wiped at every deploy, silently falling back to a local file would lose people's notes.
  if (!config.databaseUrl && process.env.REQUIRE_DATABASE_URL === "1") throw new Error("DATABASE_URL is not set. See README, Deploying.");
  g.__dbOpening ??= config.databaseUrl ? openServer(config.databaseUrl) : openEmbedded(config.localDbDir);
  try {
    g.__db = await g.__dbOpening;
  } finally {
    g.__dbOpening = undefined;
  }
  return g.__db.db;
}

export function getDb(): Db {
  if (!g.__db) throw new Error("Database not open yet: await openDb() first");
  return g.__db.db;
}

export async function closeDb(): Promise<void> {
  const open = g.__db;
  g.__db = undefined;
  await open?.close();
}

/** Opens the embedded Postgres in a folder whatever DATABASE_URL says. This is where a backup is written. */
export async function openFolder(dir: string): Promise<Db> {
  g.__db = await openEmbedded(dir);
  return g.__db.db;
}

/** First row of a query, or undefined. */
export async function one<T>(query: PromiseLike<T[]>): Promise<T | undefined> {
  return (await query)[0];
}

/** For INSERT/UPDATE … RETURNING, where a row always comes back. */
export async function returned<T>(query: PromiseLike<T[]>): Promise<T> {
  const first = (await query)[0];
  if (first === undefined) throw new Error("Expected a row");
  return first;
}

export { schema };
