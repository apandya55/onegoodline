import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { siteUrl } from "@/lib/brand";

/** Essays belong to the sites that published them, so search engines are pointed there (see essays/[id]). */
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection(); // the address is only known once the server is running
  return { sitemap: new URL("/sitemap.xml", siteUrl()).toString(), rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/account", "/notes", "/history", "/books", "/share"] } };
}
