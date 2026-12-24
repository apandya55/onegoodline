// Copies the seeded corpus into a throwaway database with no readers, for one E2E server.
import fs from "node:fs";
import path from "node:path";

const target = path.resolve(process.argv[2]);
const fixture = path.resolve(process.argv[3] ?? "data/fixture");
if (!fs.existsSync(fixture)) throw new Error("data/fixture missing: run `npm run test:fixture` first");
fs.rmSync(target, { recursive: true, force: true });
fs.cpSync(fixture, target, { recursive: true });
fs.rmSync(path.join(target, ".made-from"), { force: true });
console.log(`e2e database ready: ${target}`);
