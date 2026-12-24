import { coverPaths, coverStyle, inksOf, rulesFor, type CoverSeed } from "@/lib/cover";
import type { DayCell } from "@/lib/day";

/** An essay's lines on its field's colour. Set --h on it or above it: the height, in CSS units. */
export function CoverArt({ seed, rules, className = "" }: { seed: CoverSeed; rules?: number; className?: string }) {
  const inks = inksOf(seed.domain);
  const d = coverPaths(seed.shape, { width: 400, height: 300 }, rules ?? rulesFor(seed.readMinutes));
  return (
    <svg viewBox="0 0 400 300" preserveAspectRatio="none" aria-hidden className={`cover-art ${className}`} style={{ background: inks.ground }}>
      <path d={d.rules} stroke={inks.rule} />
      <path d={d.line} stroke={inks.line} className="bright" />
    </svg>
  );
}

const sizeOf = (title: string) => (title.length > 74 ? "xs" : title.length > 46 ? "s" : title.length > 24 ? "m" : "l");

/** An essay as a book: its title over its lines. Sized by its width; `wide` is squarer, for a phone's full width. */
export function Cover({ essay, wide = false, className = "" }: { essay: CoverSeed & { title: string }; wide?: boolean; className?: string }) {
  return (
    <span className={`book ${wide ? "book-wide" : ""} ${className}`} style={coverStyle(essay.domain)}>
      <span className="book-title" data-size={sizeOf(essay.title)}>
        {essay.title}
      </span>
      <CoverArt seed={essay} className="book-art" />
    </span>
  );
}

/** Joined days are all ruled alike, so the lines run on from one to the next. */
export const DAY_RULES = 9;

const WORDS: Record<DayCell["state"], string> = { kept: "kept", rest: "rest day", missed: "missed", open: "still open", ahead: "to come" };
export const dayName = (day: string, style: "long" | "short" | "narrow" = "long") => new Intl.DateTimeFormat("en", { weekday: style, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

/** The last seven days as one ruled page. `drawn` sweeps in the last one, for the moment it is added. */
export function WeekLine({ week, className = "", drawn = false }: { week: DayCell[]; className?: string; drawn?: boolean }) {
  return (
    <ol className={`days ${className}`} aria-label="The last seven days">
      {week.map((c, i) => (
        <li key={c.day} data-state={c.state} className={`day ${i === 0 ? "day-first" : ""} ${i === week.length - 1 ? "day-last" : ""}`}>
          <span className="sr-only">
            {dayName(c.day)}: {WORDS[c.state]}
            {c.essay ? `, ${c.essay.title}` : ""}
          </span>
          {c.essay && <CoverArt seed={c.essay} rules={DAY_RULES} className={drawn && i === week.length - 1 ? "draw" : ""} />}
          {c.state === "kept" && !c.essay && <span aria-hidden className="block h-full bg-ink" />}
        </li>
      ))}
    </ol>
  );
}
