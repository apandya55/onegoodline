import { z } from "zod";
import { rateLimit, requireUser, route } from "@/lib/api";
import { zoneOf } from "@/lib/day";
import { exportMarkdown, exportZip } from "@/lib/export";

export const GET = route(async ({ req, user, tz }) => {
  const me = requireUser(user);
  rateLimit(`export:${me.id}`, 20);
  const format = z.enum(["md", "zip"]).default("md").parse(new URL(req.url).searchParams.get("format") ?? undefined);
  const zone = await zoneOf(me.id, tz);
  if (format === "zip") {
    const { filename, bytes } = await exportZip(me.id, zone);
    return new Response(new Blob([bytes as BlobPart]), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" } });
  }
  const { filename, body } = await exportMarkdown(me.id, me.name, zone);
  return new Response(body, { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${filename}"`, "cache-control": "no-store" } });
});
