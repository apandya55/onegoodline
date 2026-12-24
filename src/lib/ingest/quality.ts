import { config } from "@/lib/config";

export type RejectReason =
  | "too-short"
  | "paywalled"
  | "link-roundup"
  | "podcast"
  | "not-an-essay"
  | "duplicate"
  | "fetch-failed"
  | "extract-failed";

/** Why a link someone pasted was turned away, in words that say what to do about it. */
export function explainRejection(reason: RejectReason, detail: string): string {
  switch (reason) {
    case "too-short": {
      const words = /^\d+/.exec(detail)?.[0];
      return `${words ? `That page has ${words} words of article text` : "That page is too short"}. One Good Line keeps pieces of ${config.ingest.minWords} words or more.`;
    }
    case "paywalled":
      return "That one is behind a paywall, so only a preview could be read.";
    case "link-roundup":
      return "That page is mostly links to other pages, not an essay.";
    case "podcast":
      return "That looks like a podcast episode without a full transcript.";
    case "not-an-essay":
      return /content-type/.test(detail) ? "That link is a file, not a web page. One Good Line reads articles on web pages." : "That page is an announcement or an episode listing, not an essay.";
    case "fetch-failed": {
      const status = /HTTP (\d{3})/.exec(detail)?.[1];
      if (status === "404" || status === "410") return "There’s nothing at that address. Check the link and try again.";
      if (status === "401" || status === "403" || status === "429") return "That site doesn’t let readers like One Good Line fetch its pages.";
      return "That site didn’t answer. Try again in a minute.";
    }
    case "extract-failed":
      return "No article text could be found on that page.";
    case "duplicate":
      return "That essay is already in the library.";
  }
}

const PAYWALL =
  /(this post is for paid subscribers|this post is for paying subscribers|keep reading with a 7-day free trial|subscribe to keep reading|already a paid subscriber\?|become a paid subscriber to read|subscribe to read the full|this (article|story|essay) is (for|available to) (subscribers|members) only|members[- ]only (content|post|article)|sign in to (continue|keep) reading|log in to continue reading|you(’|')ve reached your (free )?article limit|to continue reading,? (please )?(subscribe|sign in|log in)|unlock this (article|story|post)|start your free trial to (continue|keep) reading)/i;

const ROUNDUP_TITLE =
  /^(links?\b|link roundup|links for |.*\blinks? (for|of) (the )?(week|month)|weekly (links|roundup|reading)|friday links|sunday links|reading list|what i('m| am) reading|open thread|.*\bnewsletter\b.*|.*\bmonthly (update|roundup)\b|highlights from the comments|mailbag|model city monday|.*\bmeetups? everywhere\b)/i;

/** "The 34 best books of 2026", "A year in reading": recommendations to skim, not something to read through. */
const LIST_TITLE =
  /\b(best|favou?rite|top|most popular|most read)\b.*(\bbooks?|\breads?|\breading|\bwriting|\bstories|\bessays|\barticles|\bfiction|\bnonfiction|\bfilms|\bpodcasts)\b.*(\b20\d\d\b|\bof the year\b|\bthis year\b|\b(january|february|march|april|may|june|july|august|september|october|november|december)\b)|\byear in (reading|review|books)\b|\b20\d\d:? the year in\b|\bbooks? (i|we) (read|enjoyed|loved)\b|\b(reading|article|book|gift) list\b|\breads 20\d\d\b|\bround-?up\b|^weekly\b/i;

export const isListTitle = (title: string) => ROUNDUP_TITLE.test(title) || LIST_TITLE.test(title);

const NOT_ESSAY_TITLE =
  /^(announcing |we('| a)re hiring|job (opening|posting)|now hiring|call for (papers|submissions|applications)|event:|webinar|correction:|erratum|errata|podcast:|episode \d+|ep\.? ?\d+\b|transcript:|sponsored)/i;

export interface QualityInput {
  title: string;
  text: string;
  html: string;
  wordCount: number;
  minWords?: number;
  hasAudio?: boolean;
  /** Text of the whole fetched page (catches paywall boxes Readability discarded). */
  pageText?: string;
}

export type QualityVerdict = { ok: true } | { ok: false; reason: RejectReason; detail: string };

function linkDensity(html: string, totalWords: number): number {
  if (totalWords === 0) return 1;
  let linkWords = 0;
  for (const m of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    linkWords += m[1].replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
  }
  return linkWords / totalWords;
}

/** The corpus quality gate: stubs, roundups, audio-only posts and paywall stubs never get in. */
export function assessQuality(input: QualityInput): QualityVerdict {
  const floor = Math.max(config.ingest.minWords, input.minWords ?? 0);
  if (isListTitle(input.title)) return { ok: false, reason: "link-roundup", detail: "title marks a roundup" };
  if (NOT_ESSAY_TITLE.test(input.title)) return { ok: false, reason: "not-an-essay", detail: "title marks an announcement or episode" };

  const tail = input.text.slice(-1500);
  if (PAYWALL.test(tail) || (input.pageText && PAYWALL.test(input.pageText))) {
    return { ok: false, reason: "paywalled", detail: "paywall marker found" };
  }
  if (input.hasAudio && input.wordCount < Math.max(floor, 900)) {
    return { ok: false, reason: "podcast", detail: `audio enclosure with ${input.wordCount} words` };
  }
  if (input.wordCount < floor) return { ok: false, reason: "too-short", detail: `${input.wordCount} < ${floor} words` };
  const density = linkDensity(input.html, input.wordCount);
  if (density > 0.32) return { ok: false, reason: "link-roundup", detail: `link density ${(density * 100).toFixed(0)}%` };
  return { ok: true };
}

/** Feed content that ends in "Continue reading" or "[…]" is a teaser, not the essay. */
export function looksTruncated(text: string): boolean {
  return /(continue reading|read more|read the (full|rest)|keep reading|\[(…|\.\.\.)\]|…\s*$|\.\.\.\s*$)[\s\S]{0,80}$/i.test(text.trim());
}
