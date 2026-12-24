import { z } from "zod";
import { json, rateLimit, requireUser, route } from "@/lib/api";
import { connectThought } from "@/lib/collisions";
import { closeDay } from "@/lib/day";
import { createNote, vault } from "@/lib/ideas";
import { fromBuffer } from "@/lib/vector";

const Query = z.object({ q: z.string().max(200).optional(), group: z.enum(["recent", "concept"]).default("recent") });

export const GET = route(async ({ req, user, tz }) => {
  const me = requireUser(user);
  return json(await vault(me.id, { ...Query.parse(Object.fromEntries(new URL(req.url).searchParams)), tz }));
});

const Body = z.object({
  essayId: z.number().int().positive().nullable().default(null),
  briefId: z.number().int().positive().nullable().default(null),
  body: z.string().trim().min(1).max(4000),
  kind: z.enum(["spark", "note"]).default("spark"),
  isPublic: z.boolean().default(false),
});

export const POST = route(async ({ req, user, tz }) => {
  const me = requireUser(user);
  rateLimit(`write:${me.id}`, 300);
  const note = await createNote(me, Body.parse(await req.json()));
  // Standalone thoughts come back with what they connect to: past ideas and essays in the corpus.
  const connections = note.essayId === null ? await connectThought(me.id, note.body, { excludeNoteId: note.id }) : null;
  const closed = note.essayId === null ? null : await closeDay(me.id, tz, { essayId: note.essayId, noteId: note.id, text: note.body, vec: fromBuffer(note.embedding) });
  return json({ note, connections, closed }, { status: 201 });
});
