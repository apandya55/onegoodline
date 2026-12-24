/**
 * For the person running the site without email set up: prints a password reset link for an account.
 * Usage: npm run reset-link -- you@example.com
 * With the live database in .env, the link has to lead to the live site, so set SITE_URL to its address there too.
 */
import { closeDb, openDb } from "@/db";
import { getAuth } from "@/lib/auth";
import { publicUrl } from "@/lib/brand";
import { liveDatabase } from "./guard";

async function main() {
  const email = process.argv[2];
  if (!email) throw new Error("Usage: npm run reset-link -- you@example.com");
  process.env.PRINT_RESET_LINKS = "1";
  if (process.env.SITE_URL) process.env.BETTER_AUTH_URL = process.env.SITE_URL.trim().replace(/\/+$/, "");
  if (liveDatabase() && !publicUrl()?.startsWith("https://")) throw new Error("The database is on a server, so say where the site is: add SITE_URL=https://your-site.onrender.com to .env");
  await openDb();
  await getAuth().api.requestPasswordReset({ body: { email, redirectTo: "/reset" } });
  await new Promise((r) => setTimeout(r, 300)); // the link is sent without being awaited
  console.log("If no link is shown above, there is no account with that email.");
  await closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
