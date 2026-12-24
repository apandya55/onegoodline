export const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,22}[a-z0-9])$/;
const RESERVED = new Set([
  "account", "admin", "api", "app", "auth", "essays", "essay", "notes", "taste", "read", "u", "user", "users", "settings",
  "login", "signin", "signup", "sign-in", "sign-up", "logout", "about", "help", "support", "spark", "onegoodline", "history", "books", "line", "library", "you", "today", "forgot", "reset", "static", "public",
]);

export function normalizeHandle(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@/, "");
}

export function handleProblem(handle: string): string | null {
  if (!HANDLE_PATTERN.test(handle)) return "Handles are 3–24 characters: lowercase letters, digits and hyphens";
  if (RESERVED.has(handle)) return "That handle is reserved";
  return null;
}

/**
 * Google and GitHub don't come with a handle, and one made from a full name would put it in a public address.
 * These accounts start with a stand-in, which its reader can swap for their own once. Any other handle is permanent.
 */
export const standInHandle = () => `reader-${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
export const isStandIn = (handle: string) => /^reader-[0-9a-f]{8}$/.test(handle);
