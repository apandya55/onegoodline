import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { siteUrl } from "@/lib/brand";

/** The site's own pages. Essays are left out: search engines are sent to the original of each one. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection(); // the address is only known once the server is running
  return ["/", "/library", "/line", "/about"].map((path) => ({ url: new URL(path, siteUrl()).toString() }));
}
