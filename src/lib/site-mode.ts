import { publicUrl } from "@/lib/brand";

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/;

/**
 * On a public site, essays that aren't licensed for republishing are shown in full only to whoever runs it.
 * A copy on your own computer is private reading, so nothing is held back there. A host that forgot to set its
 * address still counts as public (the Docker image and Render say so themselves). FULL_TEXT=licensed turns the
 * rule on anywhere, which the tests use; nothing turns it off online.
 */
export function isPublicSite(): boolean {
  const url = publicUrl();
  return process.env.FULL_TEXT === "licensed" || !!process.env.RENDER || process.env.REQUIRE_DATABASE_URL === "1" || (url ? !LOCAL.test(url) : process.env.NODE_ENV === "production");
}
