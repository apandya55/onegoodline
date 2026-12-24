/**
 * Moves a whole library (essays, accounts, reading history, notes) into the current database, or backs it up.
 *   --from sqlite   the old data/spark.db file (or --path <file>)
 *   --from local    the embedded Postgres in data/pg, e.g. to move to Supabase: set DATABASE_URL and run this
 *   --corpus-only   sources and essays, no readers (test fixtures)
 *   --from server   a backup: everything in DATABASE_URL, into a new folder (--path, or data/backup-<date>)
 * Rows already in the target are left alone. Rows are matched by ID number, so once a server's library has grown
 * on its own, copying into it again can attach readers' rows to the wrong essays: it asks for --live then.
 */
import fs from "node:fs";
import { getTableColumns, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import postgres from "postgres";
import { closeDb, isLocalUrl, openDb, openFolder, schema } from "@/db";
import { config } from "@/lib/config";
import { refuseLive } from "./guard";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? "");
};
const corpusOnly = process.argv.includes("--corpus-only");

// Parents before children, so foreign keys hold.
const CORPUS = { sources: schema.sources, essays: schema.essays, essay_chunks: schema.essayChunks, skipped_items: schema.skippedItems };
const PERSONAL = {
  account: schema.account,
  // Never transfer browser sessions to a new host.
  interactions: schema.interactions,
  highlights: schema.highlights,
  briefs: schema.briefs,
  notes: schema.notes,
  days: schema.days,
  nudges: schema.nudges,
  push_subscriptions: schema.pushSubscriptions,
  widget_keys: schema.widgetKeys,
  feedback: schema.feedback,
  user_settings: schema.userSettings,
  user_source_prefs: schema.userSourcePrefs,
};

type Row = Record<string, unknown>;
type Read = (table: string) => Promise<Row[]>;

async function openSource(): Promise<{ read: Read; close: () => void | Promise<void> }> {
  if (arg("from") === "server") {
    const url = config.databaseUrl;
    if (!url) throw new Error("Set DATABASE_URL to the database to back up");
    const client = postgres(url, { max: 1, prepare: false, ssl: isLocalUrl(url) ? false : "require", onnotice: () => undefined });
    return {
      // A few hundred rows at a time, so a slow connection doesn't run into the server's time limit.
      read: async (t) => {
        const rows: Row[] = [];
        for await (const some of client<Row[]>`select * from ${client(t)}`.cursor(200)) rows.push(...some);
        return rows;
      },
      close: () => client.end(),
    };
  }
  if (arg("from") === "sqlite") {
    const { default: Database } = await import("better-sqlite3");
    const file = new Database(arg("path") || "data/spark.db", { readonly: true });
    const has = file.prepare("select 1 from sqlite_master where type = 'table' and name = ?");
    return { read: async (t) => (has.get(t) ? (file.prepare(`select * from "${t}"`).all() as Row[]) : []), close: () => void file.close() };
  }
  if (arg("from") === "local") {
    if (!config.databaseUrl && !arg("path")) throw new Error("Set DATABASE_URL to move to a server, or --path for a separate local source");
    const { PGlite } = await import("@electric-sql/pglite");
    const sourceDir = arg("path") ?? config.localDbDir;
    const { resolve } = await import("node:path");
    if (!config.databaseUrl && resolve(sourceDir) === resolve(config.localDbDir)) throw new Error("Source and destination must be different folders");
    const pg = new PGlite(sourceDir);
    // A library last opened by an older version doesn't have the newest tables yet.
    const has = async (t: string) => (await pg.query<{ t: string | null }>("select to_regclass($1) as t", [`public."${t}"`])).rows[0].t !== null;
    return { read: async (t) => ((await has(t)) ? (await pg.query<Row>(`select * from "${t}"`)).rows : []), close: () => pg.close() };
  }
  throw new Error("Say where from: --from sqlite, --from local or --from server");
}

/** SQLite has no booleans, dates or JSON; give each column the type its Postgres twin expects. */
function convert(column: { dataType: string; getSQLType(): string }, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (column.dataType === "boolean") return Boolean(v);
  if (column.dataType === "date") return v instanceof Date ? v : new Date(v as number);
  if (column.dataType === "json") return typeof v === "string" ? JSON.parse(v) : v;
  if (column.dataType === "number") return Number(v);
  if (column.getSQLType() === "bytea") return Buffer.from(v as Uint8Array);
  if (column.dataType === "custom") return JSON.parse(v as string);
  return v;
}

/** A backup goes into a folder of its own, never on top of an older one. */
function openNewBackup() {
  const dir = arg("path") || `data/backup-${new Date().toISOString().slice(0, 10)}`;
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} already has files in it. Give --path a new folder.`);
  console.log(`Backing up into ${dir}`);
  return openFolder(dir);
}

async function main() {
  const source = await openSource();
  const db = arg("from") === "server" ? await openNewBackup() : await openDb();
  if ((await db.select({ id: schema.essays.id }).from(schema.essays).limit(1)).length) {
    refuseLive("copies rows by ID number into a library that already has essays, which can attach reading history to the wrong ones");
  }
  const copy = async (name: string, table: PgTable, keep: (r: Row) => boolean = () => true): Promise<Row[]> => {
    const columns = Object.entries(getTableColumns(table));
    const all = await source.read(name);
    const rows = all.filter(keep).map((r) => Object.fromEntries(columns.filter(([, c]) => c.name in r).map(([key, c]) => [key, convert(c, r[c.name])])));
    for (let i = 0; i < rows.length; i += 50) await db.insert(table).values(rows.slice(i, i + 50)).onConflictDoNothing();
    if (columns.some(([key, c]) => key === "id" && c.dataType === "number")) {
      await db.execute(sql.raw(`select setval(pg_get_serial_sequence('"${name}"', 'id'), greatest((select coalesce(max(id), 0) from "${name}"), 1))`));
    }
    console.log(`  ${name.padEnd(18)} ${rows.length}${rows.length < all.length ? ` (${all.length - rows.length} left behind: no matching account)` : ""}`);
    return rows;
  };

  const users = corpusOnly ? [] : await copy("user", schema.user);
  const ids = new Set(users.map((u) => u.id));
  const ownerless = (r: Row) => ({ ...r, added_by_user_id: null });
  const read = source.read;
  if (corpusOnly) source.read = async (t) => (t === "sources" ? (await read(t)).map(ownerless) : read(t));
  for (const [name, table] of Object.entries(CORPUS)) await copy(name, table);
  if (!corpusOnly) for (const [name, table] of Object.entries(PERSONAL)) await copy(name, table, (r) => ids.has(r.user_id) || (name === "feedback" && r.user_id === null));
  await source.close();
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
