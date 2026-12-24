import { z } from "zod";
import { json, rateLimit, requireUser, route } from "@/lib/api";
import { searchBooks } from "@/lib/books";

const Query = z.object({ q: z.string().trim().min(2).max(200) });

export const GET = route(async ({ req, user }) => {
  const me = requireUser(user);
  rateLimit(`books:${me.id}`, 240);
  return json({ books: await searchBooks(Query.parse(Object.fromEntries(new URL(req.url).searchParams)).q) });
});
