import { z } from "zod";
import { json, rateLimit, route } from "@/lib/api";
import { DOMAIN_KEYS, type DomainKey } from "@/lib/domains";
import { searchCorpus } from "@/lib/search";

const Query = z.object({
  q: z.string().max(200).optional(),
  domain: z
    .string()
    .optional()
    .transform((v) => (v && (DOMAIN_KEYS as readonly string[]).includes(v) ? (v as DomainKey) : null)),
  window: z.enum(["5", "10", "20", "any"]).default("any"),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** Hybrid lexical + semantic search across the shared essay corpus. Open to guests and signed-in readers. */
export const GET = route(async ({ req, who }) => {
  rateLimit(`search:${who}`, 600);
  const q = Query.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json(await searchCorpus(q));
});
