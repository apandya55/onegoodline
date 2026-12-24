import { unzipSync, strFromU8 } from "fflate";
import { eq, inArray } from "drizzle-orm";
import { expect, it } from "vitest";
import { GET as exportGet } from "@/app/api/export/route";
import { getDb, schema } from "@/db";
import { getCorpus } from "@/lib/corpus";
import { createHighlight, createNote } from "@/lib/ideas";
import { req, signUp } from "./helpers";

it("exports every line and note: titles that clash get their own files, and dates are the reader's", async () => {
  const hal = await signUp("export-hal");
  const ids = (await getCorpus()).essays.slice(0, 6).map((e) => e.id);
  const titles = ["On Truth", "On truth", "On Truth?", "Index", "Loose notes", "“Curly”: \"straight\" / 真理"];
  const quotes = titles.map((_, i) => `Line number ${i}, with “quotes” and\na break.`);
  for (const [i, id] of ids.entries()) {
    await getDb().update(schema.essays).set({ title: titles[i] }).where(eq(schema.essays.id, id));
    await createHighlight(hal.user, { essayId: id, quote: quotes[i], note: `Note ${i}`, startOffset: 0, endOffset: 5 });
  }
  const spark = await createNote(hal.user, { essayId: ids[0], body: "An evening thought." });
  const loose = await createNote(hal.user, { essayId: null, body: "A loose one." });
  // 9:30 in the evening of 4 May in New York is already 5 May in London.
  await getDb().update(schema.notes).set({ createdAt: Date.parse("2026-05-04T21:30:00-04:00") }).where(inArray(schema.notes.id, [spark.id, loose.id]));

  const get = (format: string) => exportGet(req(`/api/export?format=${format}`, { cookie: `${hal.cookie}; tz=America%2FNew_York` }));
  const md = await (await get("md")).text();
  const files = Object.entries(unzipSync(new Uint8Array(await (await get("zip")).arrayBuffer()))).map(([name, bytes]) => ({ name, text: strFromU8(bytes) }));

  // A Mac or Windows disk treats names that differ only in case as one file.
  expect(new Set(files.map((f) => f.name.toLowerCase())).size).toBe(files.length);
  expect(files).toHaveLength(6 + 2);
  for (const [i] of quotes.entries()) for (const text of [md, files.map((f) => f.text).join("\n")]) expect(text).toContain(`> Line number ${i}, with “quotes” and\n> a break.\n\nNote ${i}`);
  for (const text of [md, files.map((f) => f.text).join("\n")]) {
    expect(text).toContain("An evening thought. (2026-05-04)");
    expect(text).toContain("A loose one. (2026-05-04)");
  }
  // The index links to each essay's own file.
  const index = files.find((f) => f.name.endsWith("/Index.md"))!.text;
  const links = [...index.matchAll(/\[\[(.+?)\]\]/g)].map((m) => `One Good Line/${m[1]}.md`);
  expect(links.sort()).toEqual(files.map((f) => f.name).filter((n) => !/\/(Index|Loose notes)\.md$/.test(n)).sort());
});
