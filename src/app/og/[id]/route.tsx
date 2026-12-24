import fs from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { APP_NAME, TAGLINE } from "@/lib/brand";
import { coverPaths, inksOf, rulesFor, type CoverSeed } from "@/lib/cover";
import { loadEssay } from "@/lib/essay-page";
import { visitorIp } from "@/lib/ip";
import { takeToken } from "@/lib/rate-limit";
import { getPublicNote } from "@/lib/shelf";

/** The site's own card, which has no essay to draw from. */
const SITE_SEED: CoverSeed = { domain: "technology", readMinutes: 20, shape: [0.75, -0.7, 0.6, -0.5, 0.2, 0, -0.1, 0.1] };

const font = (file: string) => fs.readFile(path.join(process.cwd(), "src/assets", file));
let literata: Promise<Buffer> | undefined;

/**
 * Link-preview card for /essays/[id] (and ?note=[noteId]): title, author, read time and, when the
 * note's author made it public, their takeaway. Private notes never reach this card. Id 0 is the site itself.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await connection();
  if (!takeToken(`og:${visitorIp(req.headers)}`, 120)) return new Response(null, { status: 429 }); // each one is drawn from scratch
  const id = Number((await params).id);
  const essay = Number.isInteger(id) && id > 0 ? await loadEssay(id) : null;
  const noteId = Number(new URL(req.url).searchParams.get("note"));
  const note = essay && Number.isInteger(noteId) && noteId > 0 ? await getPublicNote(noteId, essay.id) : null;
  const type = await (literata ??= font("literata.woff"));

  const title = essay?.title ?? TAGLINE;
  const by = essay ? (essay.author && essay.author !== essay.sourceName ? `${essay.author}, ${essay.sourceName}` : essay.sourceName) : "";
  const quote = note ? (note.body.length > 190 ? `${note.body.slice(0, 187).trimEnd()}…` : note.body) : null;
  const size = quote ? (title.length > 60 ? 40 : 50) : title.length > 90 ? 50 : title.length > 50 ? 62 : 78;
  const seed: CoverSeed = essay ?? SITE_SEED;
  const inks = inksOf(seed.domain);
  const band = quote ? 170 : 270;
  const d = coverPaths(seed.shape, { width: 1200, height: band }, rulesFor(seed.readMinutes));

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: inks.ground, color: inks.on, fontFamily: "Literata" }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "50px 64px 26px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
            {essay && (
              <div style={{ display: "flex", gap: 32, fontSize: 26, opacity: 0.88 }}>
                <span>{essay.domainLabel}</span>
                <span>{`${essay.readMinutes} min`}</span>
              </div>
            )}
            <div style={{ display: "flex", fontSize: size, lineHeight: 1.08, letterSpacing: -1.2 }}>{title}</div>
            {quote && (
              <div style={{ display: "flex", flexDirection: "column", fontSize: 30, lineHeight: 1.35 }}>
                <span>{quote}</span>
                <span style={{ fontSize: 24, marginTop: 10, opacity: 0.88 }}>{note!.shelf ? `${note!.authorName} (@${note!.shelf})` : note!.authorName}</span>
              </div>
            )}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", fontSize: 26 }}>
            <span style={{ opacity: 0.88 }}>{by}</span>
            <span style={{ letterSpacing: -0.6, fontSize: 32 }}>{APP_NAME}</span>
          </div>
        </div>
        {/* Starts higher than the band, so the first lines keep their curves. */}
        <svg width="1200" height={band * 1.2} viewBox={`0 ${-band * 0.2} 1200 ${band * 1.2}`} style={{ marginTop: -band * 0.2 }}>
          <path d={d.rules} fill="none" stroke={inks.rule} strokeWidth="1.5" />
          <path d={d.line} fill="none" stroke={inks.line} strokeWidth="7" />
        </svg>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      fonts: [
        { name: "Literata", data: type, weight: 400 },
      ],
      headers: { "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800" },
    },
  );
}
