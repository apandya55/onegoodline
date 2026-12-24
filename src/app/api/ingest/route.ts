import { z } from "zod";
import { HttpError, json, rateLimit, requireUser, route } from "@/lib/api";
import { canAdd } from "@/lib/access";
import { addUrl, getSyncState, queueSync } from "@/lib/ingest/pipeline";

export const GET = route(() => json({ sync: getSyncState() }));

const Url = z.string().trim().max(2000).url();

/** Add to the library: an essay is parsed and embedded now; a feed is registered and synced in the background. */
export const POST = route(async ({ req, user }) => {
  const me = requireUser(user);
  if (!(await canAdd(me.id))) throw new HttpError(403, "Only whoever runs this site can add to its library");
  const body = (await req.json()) as { action?: unknown; url?: unknown } | null;
  if (body?.action === "sync") {
    rateLimit(`sync:${me.id}`, 6);
    queueSync({ trigger: "ui", userId: me.id });
    return json({ started: true, sync: getSyncState() }, { status: 202 });
  }
  const url = Url.safeParse(body?.url);
  if (!url.success) throw new HttpError(400, "That isn’t a web address. Paste the full link, starting with https://");
  rateLimit(`ingest:${me.id}`, 30);
  const result = await addUrl(url.data, { userId: me.id });
  if (result.kind === "feed" && result.created) queueSync({ trigger: "ui", userId: me.id, sourceIds: [result.source.id] });
  const created = result.kind === "feed" ? result.created : result.status === "added";
  return json(result, { status: created ? 201 : 200 });
});
