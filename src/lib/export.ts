import { strToU8, zipSync } from "fflate";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { ideaLinks, loadIdeas } from "@/lib/collisions";
import { domainLabel } from "@/lib/domains";
import { readerDay } from "@/lib/streak";

interface EssayBundle {
  id: number;
  title: string;
  author: string | null;
  source: string;
  url: string;
  domain: string;
  reaction: string | null;
  highlights: Array<{ id: number; quote: string; note: string | null; createdAt: number }>;
  notes: Array<{ id: number; body: string; createdAt: number }>;
}

/** Obsidian-safe file name (no / \ : * ? " < > | # ^ [ ]). */
export function fileNameFor(title: string): string {
  return title.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
}

function yamlString(v: string): string {
  return JSON.stringify(v);
}

function quote(text: string): string {
  return text
    .split(/\n+/)
    .map((l) => `> ${l}`)
    .join("\n");
}

async function collect(userId: string) {
  const db = getDb();
  const highlights = await db.select().from(schema.highlights).where(eq(schema.highlights.userId, userId));
  const notes = await db.select().from(schema.notes).where(eq(schema.notes.userId, userId));
  const essayIds = [...new Set([...highlights.map((h) => h.essayId), ...notes.map((n) => n.essayId).filter((x): x is number => x !== null)])];
  const essays = essayIds.length
    ? await db
              .select({ id: schema.essays.id, title: schema.essays.title, author: schema.essays.author, url: schema.essays.url, domain: schema.essays.domain, source: schema.sources.name })
              .from(schema.essays)
              .innerJoin(schema.sources, eq(schema.sources.id, schema.essays.sourceId))
              .where(inArray(schema.essays.id, essayIds))
    : [];
  const reactions = essayIds.length
    ? await db
              .select({ essayId: schema.interactions.essayId, reaction: schema.interactions.reaction })
              .from(schema.interactions)
              .where(and(eq(schema.interactions.userId, userId), inArray(schema.interactions.essayId, essayIds)))
    : [];
  const bundles: EssayBundle[] = essays.map((e) => ({
    ...e,
    reaction: reactions.find((r) => r.essayId === e.id)?.reaction ?? null,
    highlights: highlights.filter((h) => h.essayId === e.id).sort((a, b) => a.startOffset - b.startOffset),
    notes: notes.filter((n) => n.essayId === e.id).sort((a, b) => a.createdAt - b.createdAt),
  }));
  bundles.sort((a, b) => a.title.localeCompare(b.title));
  const loose = notes.filter((n) => n.essayId === null);

  // Related essays: any semantic link between a thought here and a thought there.
  const items = await loadIdeas(userId);
  const links = ideaLinks(items, 0.42, 3);
  const essayOf = new Map(items.map((i) => [`${i.kind}:${i.id}`, i.essayId]));
  const related = new Map<number, Set<number>>();
  for (const [key, list] of links) {
    const from = essayOf.get(key);
    if (from === null || from === undefined) continue;
    for (const l of list) {
      const to = essayOf.get(`${l.kind}:${l.id}`);
      if (to === null || to === undefined || to === from) continue;
      related.set(from, new Set([...(related.get(from) ?? []), to]));
    }
  }
  return { bundles, loose, related };
}

function essayMarkdown(b: EssayBundle, related: Set<number> | undefined, titles: Map<number, string>, wikilinks: boolean, tz: string | null): string {
  const lines: string[] = [];
  const reaction = b.reaction === "sparked" ? "Sparked an idea" : b.reaction === "worth" ? "Worth reading" : b.reaction === "forgettable" ? "Forgettable" : null;
  lines.push(`**${b.author ?? b.source}**, ${b.source}, [original](${b.url})${reaction ? `, ${reaction}` : ""}`, "");
  if (b.highlights.length) {
    lines.push("### Highlights", "");
    for (const h of b.highlights) {
      lines.push(quote(h.quote));
      if (h.note) lines.push("", h.note);
      lines.push("");
    }
  }
  if (b.notes.length) {
    lines.push("### Sparks", "");
    for (const n of b.notes) lines.push(`- ${n.body.replace(/\n+/g, " ")} (${readerDay(n.createdAt, tz)})`);
    lines.push("");
  }
  if (related?.size) {
    lines.push("### Connects to", "");
    for (const id of related) {
      const t = titles.get(id);
      if (t) lines.push(wikilinks ? `- [[${t}]]` : `- ${t}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** One Markdown file with every highlight and note, grouped by essay. */
export async function exportMarkdown(userId: string, userName: string, tz: string | null): Promise<{ filename: string; body: string }> {
  const { bundles, loose, related } = await collect(userId);
  const titles = new Map(bundles.map((b) => [b.id, b.title]));
  const now = Date.now();
  const out: string[] = [
    "---",
    `title: ${yamlString(`One Good Line notes: ${userName}`)}`,
    `exported: ${new Date(now).toISOString()}`,
    `essays: ${bundles.length}`,
    `highlights: ${bundles.reduce((a, b) => a + b.highlights.length, 0)}`,
    `notes: ${bundles.reduce((a, b) => a + b.notes.length, 0) + loose.length}`,
    "tags: [one-good-line]",
    "---",
    "",
    `# One Good Line notes`,
    "",
  ];
  if (!bundles.length && !loose.length) out.push("_Nothing saved yet._", "");
  for (const b of bundles) out.push(`## ${b.title}`, "", essayMarkdown(b, related.get(b.id), titles, false, tz));
  if (loose.length) {
    out.push("## Loose notes", "");
    for (const n of loose) out.push(`- ${n.body.replace(/\n+/g, " ")} (${readerDay(n.createdAt, tz)})`);
    out.push("");
  }
  return { filename: `one-good-line-notes-${readerDay(now, tz)}.md`, body: out.join("\n").replace(/\n{3,}/g, "\n\n") };
}

/** Obsidian-ready ZIP: one note per essay with frontmatter and [[wikilinks]] between related essays. */
export async function exportZip(userId: string, tz: string | null): Promise<{ filename: string; bytes: Uint8Array }> {
  const { bundles, loose, related } = await collect(userId);
  const files: Record<string, Uint8Array> = {};
  // Macs and Windows treat names that differ only in capitals as one file.
  const used = new Set(["index", "loose notes"]);
  const names = new Map<number, string>();
  for (const b of bundles) {
    const base = fileNameFor(b.title);
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    used.add(name.toLowerCase());
    names.set(b.id, name);
  }
  for (const b of bundles) {
    const fm = [
      "---",
      `title: ${yamlString(b.title)}`,
      b.author ? `author: ${yamlString(b.author)}` : null,
      `source: ${yamlString(b.source)}`,
      `url: ${b.url}`,
      `domain: ${yamlString(domainLabel(b.domain))}`,
      b.reaction ? `reaction: ${b.reaction}` : null,
      `tags: [one-good-line, ${b.domain}]`,
      "---",
      "",
    ]
      .filter((l) => l !== null)
      .join("\n");
    files[`One Good Line/${names.get(b.id)}.md`] = strToU8(`${fm}# ${b.title}\n\n${essayMarkdown(b, related.get(b.id), names, true, tz)}`);
  }
  if (loose.length) {
    files["One Good Line/Loose notes.md"] = strToU8(`# Loose notes\n\n${loose.map((n) => `- ${n.body.replace(/\n+/g, " ")} (${readerDay(n.createdAt, tz)})`).join("\n")}\n`);
  }
  files["One Good Line/Index.md"] = strToU8(`# One Good Line index\n\n${bundles.map((b) => `- [[${names.get(b.id)}]]`).join("\n") || "_Nothing saved yet._"}\n`);
  return { filename: `one-good-line-notes-${readerDay(Date.now(), tz)}.zip`, bytes: zipSync(files, { level: 6 }) };
}
