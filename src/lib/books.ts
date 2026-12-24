import { z } from "zod";
import { HttpError } from "@/lib/errors";

/** A real, published book, as Open Library knows it. */
export interface Book {
  key: string;
  title: string;
  author: string;
  year: number | null;
  coverId: number | null;
}

const Doc = z.object({
  key: z.string().regex(/^\/works\/OL\d+W$/),
  title: z.string(),
  author_name: z.array(z.string()).optional(),
  first_publish_year: z.number().optional(),
  cover_i: z.number().optional(),
});

async function query(params: Record<string, string>): Promise<Book[]> {
  const url = `https://openlibrary.org/search.json?${new URLSearchParams({ ...params, fields: "key,title,author_name,first_publish_year,cover_i" })}`;
  let body: { docs?: unknown[] };
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = (await res.json()) as { docs?: unknown[] };
  } catch (err) {
    console.error("[books] lookup failed", err);
    throw new HttpError(502, "The book catalogue isn’t answering. Try again in a minute.");
  }
  return (body.docs ?? []).flatMap((d): Book[] => {
    const doc = Doc.safeParse(d);
    if (!doc.success || !doc.data.author_name?.length) return [];
    return [{ key: doc.data.key, title: doc.data.title.slice(0, 200), author: doc.data.author_name.slice(0, 2).join(" and ").slice(0, 160), year: doc.data.first_publish_year ?? null, coverId: doc.data.cover_i && doc.data.cover_i > 0 ? doc.data.cover_i : null }];
  });
}

export const searchBooks = (q: string) => query({ q, limit: "8" });

/** Looked up again by key when a brief is requested, so a brief can only be about a book that exists. */
export async function bookByKey(key: string): Promise<Book | null> {
  return (await query({ q: `key:${key}`, limit: "1" }))[0] ?? null;
}
