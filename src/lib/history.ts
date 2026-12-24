import { getCorpus } from "@/lib/corpus";
import { tasteOf, toRef, type EssayRef, type Viewer } from "@/lib/taste";

export type HistoryStatus = "finished" | "reading" | "opened" | "dropped";

export interface HistoryItem extends EssayRef {
  at: number;
  progress: number;
  status: HistoryStatus;
  reaction: "forgettable" | "worth" | "sparked" | null;
  saved: boolean;
}

export interface History {
  items: HistoryItem[];
  week: { opened: number; finished: number; minutes: number };
}

/** Every essay this reader has opened, latest first. Guests get the same view from their browser's own log. */
export async function history(viewer: Viewer, now = Date.now()): Promise<History> {
  const [taste, corpus] = await Promise.all([tasteOf(viewer), getCorpus()]);
  const weekAgo = now - 7 * 86_400_000;
  const week = { opened: 0, finished: 0, minutes: 0 };
  const items: HistoryItem[] = [];
  for (const e of taste.events) {
    const i = corpus.index.get(e.essayId);
    if (!e.opened || i === undefined) continue;
    const dropped = e.bailed;
    const finished = !dropped && (e.maxScroll >= 0.9 || e.reaction !== null);
    items.push({
      ...toRef(corpus.essays[i]),
      at: e.at,
      progress: e.maxScroll,
      status: dropped ? "dropped" : finished ? "finished" : e.maxScroll >= 0.03 ? "reading" : "opened",
      reaction: e.reaction,
      saved: e.saved,
    });
    if (e.at >= weekAgo) {
      week.opened++;
      if (finished) week.finished++;
      week.minutes += e.activeSeconds / 60;
    }
  }
  week.minutes = Math.round(week.minutes);
  return { items: items.sort((a, b) => b.at - a.at), week };
}
