/**
 * How the Docker image starts. Pages built ahead of time contain the site's own address (link previews
 * need it in full), but the address is only known where the image runs. The build writes PLACEHOLDER,
 * and this puts the real address in its place before starting the server in this same process.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PLACEHOLDER = "https://address-set-at-start.invalid";
const root = process.cwd();
const address = (process.env.BETTER_AUTH_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 3000}`).trim().replace(/\/+$/, "");

const pages = path.join(root, ".next/server");
for (const name of fs.readdirSync(pages, { recursive: true })) {
  if (!/\.(html|rsc|meta|body)$/.test(name)) continue;
  const file = path.join(pages, name);
  const text = fs.readFileSync(file, "utf8");
  if (text.includes(PLACEHOLDER)) fs.writeFileSync(file, text.replaceAll(PLACEHOLDER, address));
}

await import(pathToFileURL(path.join(root, "server.js")).href);
