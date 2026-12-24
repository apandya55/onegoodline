// The seeded corpus plus the classic essays, embedded once and reused until the essays or migrations change.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const [from, to] = ["data/fixture", "data/fixture-public"];
if (!fs.existsSync(from)) throw new Error("data/fixture missing: run `npm run test:fixture` first");
const stamp = `${to}/.made-from`;
const now = ["content/classics.json", "drizzle/meta/_journal.json", from].map((f) => fs.statSync(f).mtimeMs).join(" ");
if (!fs.existsSync(stamp) || fs.readFileSync(stamp, "utf8") !== now) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
  execFileSync("npx", ["tsx", "scripts/classics.ts"], { stdio: "inherit", env: { ...process.env, LOCAL_DB_DIR: to, DATABASE_URL: "" } });
  fs.writeFileSync(stamp, now);
}
