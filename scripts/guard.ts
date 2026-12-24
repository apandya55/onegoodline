import { isLocalUrl } from "@/db";
import { config } from "@/lib/config";

export const liveDatabase = () => !!config.databaseUrl && !isLocalUrl(config.databaseUrl);

/** `.env` holds the live database's address once the site is online, so a script that could do harm there asks to be told. */
export function refuseLive(effect: string, live = liveDatabase()): void {
  if (!live || process.argv.includes("--live")) return;
  console.error(`This ${effect}, and it is pointed at a server, not this computer. Nothing was changed. Run it again with --live if you mean it.`);
  process.exit(1);
}
