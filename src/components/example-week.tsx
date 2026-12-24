import { CoverArt, DAY_RULES, dayName } from "@/components/cover-art";
import type { CoverSeed } from "@/lib/cover";

/** Real lines from the classic essays in the library, shown to visitors who have none of their own yet. */
const WEEK: Array<{ seed: CoverSeed; line?: string; from?: string }> = [
  { seed: { domain: "thinking", readMinutes: 6, shape: [-0.7, 0.5, -0.3, 0.6, 0.2, 0, -0.1, 0.1] }, line: "An adventure is only an inconvenience rightly considered.", from: "G. K. Chesterton, On Running After One’s Hat" },
  { seed: { domain: "culture", readMinutes: 14, shape: [0.6, -0.6, 0.7, -0.4, 0, 0.1, 0, -0.1] } },
  { seed: { domain: "philosophy", readMinutes: 5, shape: [-0.4, 0.7, 0.2, -0.6, 0.1, 0, 0.2, 0] }, line: "To travel hopefully is a better thing than to arrive.", from: "Robert Louis Stevenson, El Dorado" },
  { seed: { domain: "science", readMinutes: 11, shape: [0.8, 0.1, -0.7, 0.3, 0, -0.1, 0, 0.1] } },
  { seed: { domain: "psychology", readMinutes: 16, shape: [-0.6, 0.4, 0.6, -0.5, 0, 0, 0.1, 0] } },
  { seed: { domain: "progress", readMinutes: 7, shape: [0.5, -0.8, 0.1, 0.6, -0.1, 0, 0, 0] } },
  { seed: { domain: "business", readMinutes: 3, shape: [-0.7, 0.2, 0.7, -0.2, 0, 0.1, 0, 0] }, line: "Reading maketh a full man; conference a ready man; and writing an exact man.", from: "Francis Bacon, Of Studies" },
];

export function ExampleWeek() {
  return (
    <figure className="[--h:4.5rem] sm:[--h:8rem]" data-testid="example-week">
      <ol className="days" aria-hidden>
        {WEEK.map((d, i) => (
          <li key={i} data-state="kept" className={`day ${i === 0 ? "day-first" : ""} ${i === 6 ? "day-last" : ""}`}>
            <CoverArt seed={d.seed} rules={DAY_RULES} />
          </li>
        ))}
      </ol>
      <figcaption className="mt-3 text-[0.875rem] text-muted">An example week. Each tile is an essay, and yours will look different.</figcaption>
      <ol className="mt-5 grid gap-x-10 sm:grid-cols-3">
        {WEEK.map((d, i) =>
          d.line ? (
            <li key={i} className="border-t border-rule py-4">
              <p className="text-[0.875rem] text-muted">{dayName(`2024-01-0${i + 1}`)}</p>
              <p className="serif mt-1.5 text-[1.125rem] leading-[1.5]">{d.line}</p>
              <p className="mt-1.5 text-[0.875rem] text-muted">{d.from}</p>
            </li>
          ) : null,
        )}
      </ol>
    </figure>
  );
}
