import { sql } from "drizzle-orm";
import { schema } from "@/db";
import { hostOf } from "@/lib/ingest/url";

export interface License {
  name: string;
  url: string;
  /** Set when the site asks for its terms to be linked above the text. */
  terms?: string;
}

const BY: License = { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" };
const BY_SA: License = { name: "CC BY-SA 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/" };
export const CLASSICS_FEED = "manual:classics";
const PDR_FEED = "https://publicdomainreview.org/rss.xml";

/**
 * Sources whose own pages say anyone may republish the writing, each read by hand on 2026-12-23. Everything
 * else is somebody's copyright: on a public site it is shown as a preview with a link to the original.
 * Kept in code, so nobody can open up a source by editing a row or adding a feed. Before adding one, check
 * that the notice covers the whole site and not a single picture.
 *
 * The Public Domain Review decides piece by piece: everything under /collection/ is shared, but an essay only
 * when a line at its end says so, which book excerpts don't have. Its terms also ask for the author's name.
 */
const OPEN: Record<string, { host: string; license: License }> = {
  "https://brooker.co.za/blog/rss.xml": { host: "brooker.co.za", license: BY },
  "https://ourworldindata.org/atom.xml": { host: "ourworldindata.org", license: BY },
  "https://www.strongtowns.org/journal?format=rss": { host: "strongtowns.org", license: BY_SA },
  [PDR_FEED]: { host: "publicdomainreview.org", license: { ...BY_SA, terms: "https://publicdomainreview.org/legal/" } },
  "https://gwern.net/sitemap.xml": { host: "gwern.net", license: { name: "CC0", url: "https://creativecommons.org/publicdomain/zero/1.0/" } },
  [CLASSICS_FEED]: { host: "gutenberg.org", license: { name: "Public domain in the United States", url: "https://www.gutenberg.org/policy/permission.html" } },
};

/** Whether the essay's own text carries that line. Only this source's rows are searched. */
export const saysShared = sql<boolean>`case when ${schema.sources.feedUrl} = ${PDR_FEED} then ${schema.essays.contentText} ~ 'published under a CC BY-SA licen[sc]e' else false end`;

/** The license an essay may be republished under, or null. Its own address has to be on the licensed site. */
export function licenseOf(essay: { feedUrl: string; url: string; author?: string | null; saysShared?: boolean }): License | null {
  const open = OPEN[essay.feedUrl];
  if (!open || hostOf(essay.url).replace(/^www\./, "") !== open.host) return null;
  if (essay.feedUrl === PDR_FEED && !(essay.author && (essay.saysShared || new URL(essay.url).pathname.startsWith("/collection/")))) return null;
  return open.license;
}
