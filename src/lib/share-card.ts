import { APP_NAME } from "@/lib/brand";
import { coverPaths, inksOf, rulesFor, type CoverSeed } from "@/lib/cover";

export interface ShareLine {
  text: string;
  title: string;
  author: string | null;
  seed: CoverSeed;
  /** Days in a row, when there is a run worth showing. */
  run?: number;
}

const W = 1080;
const H = 1350;
const PAD = 84;

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const longer = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(longer).width > width) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  if (line) lines.push(line);
  return lines;
}

/** The page's own font for a class, so the picture matches the screen. */
function family(className: string): string {
  const probe = document.createElement("span");
  probe.className = className;
  document.body.append(probe);
  const name = getComputedStyle(probe).fontFamily;
  probe.remove();
  return name;
}

/** Drawn in the browser: a kept line never has to leave the device to become a picture. */
async function draw(line: ShareLine): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const inks = inksOf(line.seed.domain);
  const [serif, sans] = [family("serif"), family("")];
  await Promise.all([`500 68px ${serif}`, `600 34px ${serif}`, `600 32px ${sans}`, `32px ${sans}`].map((f) => document.fonts.load(f).catch(() => undefined)));

  ctx.fillStyle = inks.ground;
  ctx.fillRect(0, 0, W, H);

  // The drawing fills the foot of the card, the way it does on a cover.
  const band = 520;
  const d = coverPaths(line.seed.shape, { width: W, height: band }, rulesFor(line.seed.readMinutes) + 4);
  ctx.save();
  ctx.translate(0, H - band);
  ctx.strokeStyle = inks.rule;
  ctx.lineWidth = 2;
  ctx.stroke(new Path2D(d.rules));
  ctx.strokeStyle = inks.line;
  ctx.lineWidth = 11;
  ctx.stroke(new Path2D(d.line));
  ctx.restore();

  ctx.fillStyle = inks.on;
  ctx.textBaseline = "alphabetic";
  // The largest size that fits. A very long line is cut at a word.
  const room = 540;
  let size = 76;
  let lines: string[] = [];
  for (; size >= 34; size -= 3) {
    ctx.font = `500 ${size}px ${serif}`;
    lines = wrap(ctx, line.text, W - PAD * 2);
    if (lines.length * size * 1.3 <= room) break;
  }
  size = Math.max(size, 34);
  const most = Math.floor(room / (size * 1.3));
  if (lines.length > most) lines = [...lines.slice(0, most - 1), `${lines[most - 1].replace(/[\s,.;:]+\S*$/, "")}…`];
  let y = 72 + size;
  for (const l of lines) {
    ctx.fillText(l, PAD, y, W - PAD * 2);
    y += size * 1.3;
  }

  const foot = H - band - 64;
  const side = 330;
  ctx.font = `600 32px ${sans}`;
  let title = line.title;
  while (ctx.measureText(title).width > W - PAD * 2 - side && title.includes(" ")) title = `${title.replace(/…$/, "").replace(/\s+\S*$/, "")}…`;
  ctx.fillText(title, PAD, line.author ? foot - 44 : foot, W - PAD * 2 - side);
  ctx.font = `32px ${sans}`;
  if (line.author) ctx.fillText(line.author, PAD, foot, W - PAD * 2 - side);
  ctx.textAlign = "right";
  if (line.run && line.run > 1) ctx.fillText(`${line.run} days in a row`, W - PAD, foot - 44);
  ctx.font = `600 36px ${serif}`;
  ctx.fillText(APP_NAME, W - PAD, foot);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no image"))), "image/png"));
}

/** Opens the phone's share sheet with the picture, or saves it where there is none. */
export async function shareLine(line: ShareLine): Promise<"shared" | "saved" | "cancelled"> {
  const file = new File([await draw(line)], "my-line.png", { type: "image/png" });
  if (navigator.canShare?.({ files: [file] }) && window.matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ files: [file] });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return "saved";
}
