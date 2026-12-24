import { domainLabel } from "@/lib/domains";
import { dot, weightedCentroid, type Vec } from "@/lib/vector";

/* ───────────────────────────── time windows ───────────────────────────── */

export type TimeWindow = "5" | "10" | "20" | "any";

export const WINDOWS: Record<TimeWindow, { label: string; min: number; max: number; hint: string }> = {
  "5": { label: "5 min", min: 0, max: 6, hint: "6 minutes or less" },
  "10": { label: "10 min", min: 7, max: 14, hint: "7 to 14 minutes" },
  "20": { label: "20+ min", min: 15, max: Number.POSITIVE_INFINITY, hint: "15 minutes or more" },
  any: { label: "Any", min: 0, max: Number.POSITIVE_INFINITY, hint: "any length" },
};

export function isTimeWindow(v: unknown): v is TimeWindow {
  return v === "5" || v === "10" || v === "20" || v === "any";
}

export function inWindow(readMinutes: number, w: TimeWindow): boolean {
  const { min, max } = WINDOWS[w];
  return readMinutes >= min && readMinutes <= max;
}

/* ───────────────────────────── signals and taste profile ───────────────────────────── */

export type SignalKind = "sparked" | "worth" | "complete" | "calibration" | "saved" | "forgettable" | "bailed";

/**
 * Signed weight per signal. Ratings are the product spec's (-1, -0.5, +1, +2.5).
 * Implicit signals are deliberately weaker than explicit ones.
 */
export const SIGNAL_WEIGHTS: Record<SignalKind, number> = {
  sparked: 2.5,
  worth: 1.0,
  complete: 0.6, // finished (≥70% continuous scroll) without rating
  calibration: 0.75, // picked as intriguing during first-run calibration
  saved: 0.3,
  forgettable: -0.5,
  bailed: -1.0,
};

export const HALF_LIFE_DAYS = 45;
export const NEG_PENALTY = 0.65;
export const EXPLORE_SHARE = 0.3;

/**
 * Discovery dial. Each setting is an exact schedule over slate slots; the offset makes sure
 * even "focused" puts its first wildcard inside the visible queue (slot 5), never on the hero.
 */
export type Discovery = "focused" | "balanced" | "wildcard";
export const DISCOVERY: Record<Discovery, { share: number; offset: number; label: string }> = {
  focused: { share: 0.15, offset: 0.25, label: "Focused 85/15" },
  balanced: { share: 0.3, offset: 0, label: "Balanced 70/30" },
  wildcard: { share: 0.5, offset: 0, label: "Wildcard 50/50" },
};
export function isDiscovery(v: unknown): v is Discovery {
  return v === "focused" || v === "balanced" || v === "wildcard";
}
export const NOVELTY_ZONE: [number, number] = [0.1, 0.4];
export const MMR_LAMBDA = 0.7;
export const RECENT_READS_FOR_EXPLORE = 5;
/**
 * Each of the last three reads or picks from a source takes this much off the next one from it, so a big source
 * can't fill every day. Two at most count: enough to move on, too little to bring back what a reader swaps away.
 */
export const REPEAT_PENALTY = 0.3;
export const REPEAT_MEMORY = 3;
/** The top pick moves through this many of the best matches, one a day, so an essay nobody opened isn't offered again tomorrow. */
export const DAILY_TURN = 5;
/** MMR weighs only the best-scoring candidates for a slot, so ranking stays fast as the library grows. */
export const MMR_POOL = 250;

export interface InteractionLike {
  essayId: number;
  reaction: "forgettable" | "worth" | "sparked" | null;
  bailed: boolean;
  maxScroll: number;
  calibrated: boolean;
  saved: boolean;
  updatedAt: number;
}

export interface Signal {
  essayId: number;
  kind: SignalKind;
  weight: number;
  at: number;
}

/** One signal per essay; the strongest explicit evidence wins. */
export function signalOf(i: InteractionLike): Signal | null {
  let kind: SignalKind | null = null;
  if (i.bailed) kind = "bailed";
  else if (i.reaction) kind = i.reaction;
  else if (i.maxScroll >= 0.7) kind = "complete";
  else if (i.calibrated) kind = "calibration";
  else if (i.saved) kind = "saved";
  return kind ? { essayId: i.essayId, kind, weight: SIGNAL_WEIGHTS[kind], at: i.updatedAt } : null;
}

export interface Anchor {
  essayId: number;
  kind: SignalKind;
  weight: number;
  vec: Vec;
}

export interface TasteProfile {
  pos: Vec | null;
  neg: Vec | null;
  posMass: number;
  negMass: number;
  positives: Anchor[];
  negatives: Anchor[];
}

export function decay(at: number, now: number, halfLifeDays = HALF_LIFE_DAYS): number {
  const days = Math.max(0, now - at) / 86_400_000;
  return Math.pow(0.5, days / halfLifeDays);
}

/**
 * Positive centroid: recency-decayed weighted mean of liked essays (Sparked 2.5×).
 * Negative centroid: the same over bailed and forgettable essays.
 */
export function buildProfile(signals: Signal[], vectorOf: (essayId: number) => Vec | undefined, now: number): TasteProfile {
  const positives: Anchor[] = [];
  const negatives: Anchor[] = [];
  for (const s of signals) {
    const vec = vectorOf(s.essayId);
    if (!vec) continue;
    const w = Math.abs(s.weight) * decay(s.at, now);
    (s.weight > 0 ? positives : negatives).push({ essayId: s.essayId, kind: s.kind, weight: w, vec });
  }
  return {
    pos: weightedCentroid(positives.map((a) => a.vec), positives.map((a) => a.weight)),
    neg: weightedCentroid(negatives.map((a) => a.vec), negatives.map((a) => a.weight)),
    posMass: positives.reduce((acc, a) => acc + a.weight, 0),
    negMass: negatives.reduce((acc, a) => acc + a.weight, 0),
    positives,
    negatives,
  };
}

/** Learned per-source bonus from how this reader treated the source before, Bayesian-shrunk. */
export function sourceAffinity(history: Array<{ sourceId: number; kind: SignalKind }>): Map<number, number> {
  const value: Record<SignalKind, number> = { sparked: 1, worth: 0.6, complete: 0.4, calibration: 0.2, saved: 0.1, forgettable: -0.3, bailed: -0.6 };
  const acc = new Map<number, { sum: number; n: number }>();
  for (const h of history) {
    const cur = acc.get(h.sourceId) ?? { sum: 0, n: 0 };
    cur.sum += value[h.kind];
    cur.n += 1;
    acc.set(h.sourceId, cur);
  }
  const out = new Map<number, number>();
  for (const [id, { sum, n }] of acc) out.set(id, Math.max(-0.06, Math.min(0.06, (0.08 * sum) / (n + 2))));
  return out;
}

/* ───────────────────────────── ranking ───────────────────────────── */

export interface CandidateMeta {
  id: number;
  title: string;
  author: string | null;
  sourceId: number;
  sourceName: string;
  domain: string;
  readMinutes: number;
  wordCount: number;
}

export interface RankInput {
  essays: CandidateMeta[];
  /** Unit embedding vectors, parallel to essays. */
  vectors: Vec[];
  profile: TasteProfile;
  window: TimeWindow;
  /** Read, opened, bailed or explicitly excluded essays. */
  exclude: Set<number>;
  /** Domains of the reader's last few reads, newest first. */
  recentDomains: string[];
  /** The same reads by id. */
  recentReads: number[];
  /** The reader's day, as a count. */
  turn?: number;
  sourcePrefs: Map<number, "boost" | "mute" | "neutral">;
  affinity: Map<number, number>;
  titleOf: (essayId: number) => string;
  limit?: number;
  discovery?: Discovery;
}

export type Slot = "exploit" | "explore";

export interface RankedItem {
  essayId: number;
  slot: Slot;
  score: number;
  /** cos(essay, positive centroid), or null before any positive signal. */
  affinity: number | null;
  reason: string;
  /** Similarity behind the reason: to the essay it names, or to the reader's taste for a wildcard. */
  overlap: number | null;
  wildcardDomain?: string;
}

/**
 * Explore slots follow an exact schedule. Balanced (30%): slots 4, 7, 10. Wildcard (50%): 2, 4, 6 …
 * Focused (15%): 5, 12, 19. The hero (slot 1) is always exploit.
 */
export function isExploreSlot(k: number, share = EXPLORE_SHARE, offset = 0): boolean {
  if (k <= 1) return false;
  return Math.floor(k * share + offset + 1e-9) > Math.floor((k - 1) * share + offset + 1e-9);
}

function authorKey(c: CandidateMeta): string {
  return (c.author ?? c.sourceName).toLowerCase().replace(/[^a-z]/g, "");
}

function substance(words: number): number {
  // 0 at the 350-word floor, 1 at ~6,000 words: favours essays with room to develop an idea.
  return Math.max(0, Math.min(1, Math.log(words / 350) / Math.log(6000 / 350)));
}

export function exploitScore(vec: Vec, profile: TasteProfile, bonus: number): number {
  const pos = profile.pos ? dot(vec, profile.pos) : 0;
  const neg = profile.neg ? dot(vec, profile.neg) : 0;
  return pos - NEG_PENALTY * neg + bonus;
}

function clip(title: string, n = 52): string {
  return title.length > n ? title.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : title;
}

/** The one honest reason an exploit pick is here, and the similarity that backs it. */
function explainExploit(i: number, input: RankInput, coldStart: boolean): { reason: string; overlap: number | null } {
  const { profile, vectors, essays } = input;
  const c = essays[i];
  const own = profile.positives.find((a) => a.essayId === c.id);
  if (own) return { reason: own.kind === "calibration" ? "One of your starting picks" : "You saved this for later", overlap: null };
  if (profile.positives.length) {
    let best: Anchor = profile.positives[0];
    let bestSim = -2;
    for (const a of profile.positives) {
      const s = dot(vectors[i], a.vec);
      if (s > bestSim) {
        bestSim = s;
        best = a;
      }
    }
    if (input.sourcePrefs.get(c.sourceId) === "boost" && bestSim < 0.2) return { reason: `From ${c.sourceName}, a source you boosted`, overlap: null };
    if (bestSim < 0.3) return { reason: "Something different from what you have read so far", overlap: null };
    const t = `“${clip(input.titleOf(best.essayId))}”`;
    const because: Partial<Record<SignalKind, string>> = {
      sparked: `Close to ${t}, which sparked an idea`,
      worth: `Close to ${t}, which you rated worth reading`,
      complete: `In the vein of ${t}, which you read to the end`,
      calibration: `Near ${t}, one of your starting picks`,
    };
    return { reason: because[best.kind] ?? `Like ${t}, which you saved`, overlap: bestSim };
  }
  if (profile.negatives.length) {
    const worst = profile.negatives.reduce((a, b) => (b.weight > a.weight ? b : a));
    return { reason: `Far from “${clip(input.titleOf(worst.essayId), 40)}”, which you passed on`, overlap: dot(vectors[i], worst.vec) };
  }
  if (input.sourcePrefs.get(c.sourceId) === "boost") return { reason: `From ${c.sourceName}, a source you boosted`, overlap: null };
  return { reason: coldStart ? `A good place to start in ${domainLabel(c.domain).toLowerCase()}` : `Strong match from ${domainLabel(c.domain)}`, overlap: null };
}

/**
 * Builds the slate. Exploit slots rank by cos(pos) − 0.65·cos(neg) + source
 * bonus; explore slots pull high-substance essays from domains outside the
 * last five reads whose similarity to the taste centroid sits in the 0.10–0.40
 * "productive novelty" zone. Every slot is chosen by MMR (λ = 0.7) against
 * what is already on the slate, with hard rules against back-to-back authors
 * and near-duplicate topics. The reader's last reads count as what came
 * before slot 1, so these rules hold from one day to the next as well.
 */
export function rankSlate(input: RankInput): RankedItem[] {
  const limit = input.limit ?? 10;
  const { essays, vectors, profile } = input;
  const coldStart = !profile.pos;

  const pool: number[] = [];
  for (let i = 0; i < essays.length; i++) {
    const c = essays[i];
    if (input.exclude.has(c.id)) continue;
    if (!inWindow(c.readMinutes, input.window)) continue;
    if (input.sourcePrefs.get(c.sourceId) === "mute") continue;
    pool.push(i);
  }
  if (pool.length === 0) return [];

  const bonusOf = (i: number) =>
    (input.sourcePrefs.get(essays[i].sourceId) === "boost" ? 0.08 : 0) + (input.affinity.get(essays[i].sourceId) ?? 0);

  // Domain centroids over the pool: in cold start, "representative" means close to its domain's centre.
  const domainCentre = new Map<string, Vec>();
  const turn = input.turn ?? 0;
  let fieldOfTheDay: string | null = null;
  if (coldStart) {
    const groups = new Map<string, number[]>();
    for (const i of pool) {
      const group = groups.get(essays[i].domain);
      if (group) group.push(i);
      else groups.set(essays[i].domain, [i]);
    }
    fieldOfTheDay = [...groups.keys()].sort()[turn % groups.size];
    for (const [d, idx] of groups) {
      const c = weightedCentroid(idx.map((i) => vectors[i]), idx.map(() => 1));
      if (c) domainCentre.set(d, c);
    }
  }

  const exploit = new Map<number, number>();
  for (const i of pool) {
    let s = exploitScore(vectors[i], profile, bonusOf(i));
    if (coldStart) {
      const centre = domainCentre.get(essays[i].domain);
      s += (centre ? dot(vectors[i], centre) : 0) * 0.5 + substance(essays[i].wordCount) * 0.15;
    }
    exploit.set(i, s);
  }

  const recent = new Set(input.recentDomains.slice(0, RECENT_READS_FOR_EXPLORE));
  const exploreScore = (i: number, zone: [number, number]): number | null => {
    const sim = profile.pos ? dot(vectors[i], profile.pos) : null;
    if (sim !== null && (sim < zone[0] || sim > zone[1])) return null;
    const mid = (zone[0] + zone[1]) / 2;
    const half = (zone[1] - zone[0]) / 2;
    const centrality = sim === null ? 0.5 : 1 - Math.abs(sim - mid) / half;
    const neg = profile.neg ? Math.max(0, dot(vectors[i], profile.neg)) : 0;
    return 0.6 * substance(essays[i].wordCount) + 0.4 * centrality - NEG_PENALTY * neg + bonusOf(i);
  };

  const chosen: number[] = [];
  const slots: RankedItem[] = [];
  const authorsUsed = new Map<string, number>();
  const read = input.recentReads.map((id) => essays.findIndex((e) => e.id === id)).filter((i) => i >= 0).reverse();

  const pick = (fit: Map<number, number>, nth = 0): number | null => {
    if (fit.size === 0) return null;
    const before = [...read, ...chosen];
    const lately = before.slice(-REPEAT_MEMORY).map((i) => essays[i].sourceId);
    const all = new Map([...fit].map(([i, s]) => [i, s - REPEAT_PENALTY * Math.min(2, lately.filter((id) => id === essays[i].sourceId).length)]));
    const scores = all.size > MMR_POOL ? new Map([...all].sort((a, b) => b[1] - a[1] || essays[a[0]].id - essays[b[0]].id).slice(0, MMR_POOL)) : all;
    const vals = [...scores.values()];
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const prev = before.at(-1) ?? null;
    const ranked: Array<{ i: number; mmr: number }> = [];
    for (const [i, s] of scores) {
      if (chosen.includes(i)) continue;
      const a = authorKey(essays[i]);
      if (prev !== null) {
        if (authorKey(essays[prev]) === a) continue; // never the same author back-to-back
        if (dot(vectors[i], vectors[prev]) > 0.8) continue; // near-identical topic back-to-back
      }
      if ((authorsUsed.get(a) ?? 0) >= 2) continue;
      const rel = hi > lo ? (s - lo) / (hi - lo) : 1;
      let maxSim = 0;
      for (const j of chosen) maxSim = Math.max(maxSim, dot(vectors[i], vectors[j]));
      ranked.push({ i, mmr: MMR_LAMBDA * rel - (1 - MMR_LAMBDA) * maxSim });
    }
    ranked.sort((a, b) => b.mmr - a.mmr || essays[a.i].id - essays[b.i].id);
    return ranked[nth % Math.max(1, Math.min(DAILY_TURN, ranked.length))]?.i ?? null;
  };

  for (let k = 1; k <= limit; k++) {
    let idx: number | null = null;
    let slot: Slot = "exploit";
    const dial = DISCOVERY[input.discovery ?? "balanced"];
    if (isExploreSlot(k, dial.share, dial.offset)) {
      const slateDomains = new Set(chosen.map((i) => essays[i].domain));
      // Widen gradually if the strict zone or the domain rule leaves nothing.
      const attempts: Array<{ zone: [number, number]; domainOk: (d: string) => boolean }> = [
        { zone: NOVELTY_ZONE, domainOk: (d) => !recent.has(d) && !slateDomains.has(d) },
        { zone: NOVELTY_ZONE, domainOk: (d) => !recent.has(d) },
        { zone: [0.0, 0.5], domainOk: (d) => !recent.has(d) },
        { zone: [-1, 1], domainOk: (d) => !slateDomains.has(d) },
      ];
      for (const at of attempts) {
        const scores = new Map<number, number>();
        for (const i of pool) {
          if (chosen.includes(i) || !at.domainOk(essays[i].domain)) continue;
          const s = exploreScore(i, at.zone);
          if (s !== null) scores.set(i, s);
        }
        idx = pick(scores);
        if (idx !== null) break;
      }
      if (idx !== null) slot = "explore";
    }
    if (idx === null) {
      const scores = new Map<number, number>();
      // Cold start: rotate through domains so the first slate is genuinely balanced.
      const usedDomains = new Set(chosen.map((j) => essays[j].domain));
      const freshDomainLeft = coldStart && pool.some((p) => !chosen.includes(p) && !usedDomains.has(essays[p].domain));
      for (const i of pool) {
        if (chosen.includes(i)) continue;
        if (freshDomainLeft && usedDomains.has(essays[i].domain)) continue;
        if (k === 1 && fieldOfTheDay && essays[i].domain !== fieldOfTheDay) continue;
        scores.set(i, exploit.get(i) ?? 0);
      }
      idx = pick(scores, k === 1 && !coldStart ? turn : 0);
      if (idx === null) {
        // Constraints exhausted (tiny pools): relax to plain best remaining.
        const rest = pool.filter((i) => !chosen.includes(i)).sort((a, b) => (exploit.get(b) ?? 0) - (exploit.get(a) ?? 0));
        idx = rest[0] ?? null;
      }
      slot = "exploit";
    }
    if (idx === null) break;
    chosen.push(idx);
    const a = authorKey(essays[idx]);
    authorsUsed.set(a, (authorsUsed.get(a) ?? 0) + 1);
    const c = essays[idx];
    const aff = profile.pos ? dot(vectors[idx], profile.pos) : null;
    slots.push(
      slot === "explore"
        ? { essayId: c.id, slot, score: exploreScore(idx, [-1, 1]) ?? 0, affinity: aff, reason: `${domainLabel(c.domain)} for a change, away from what you usually read`, overlap: aff, wildcardDomain: domainLabel(c.domain) }
        : { essayId: c.id, slot, score: exploit.get(idx) ?? 0, affinity: aff, ...explainExploit(idx, input, coldStart) },
    );
  }
  return slots;
}

/** Exploit score for every candidate in the window, best first: used by tests and the Observatory. */
export function scoreAll(input: RankInput): Array<{ essayId: number; score: number }> {
  const out: Array<{ essayId: number; score: number }> = [];
  for (let i = 0; i < input.essays.length; i++) {
    const c = input.essays[i];
    if (input.exclude.has(c.id) || !inWindow(c.readMinutes, input.window)) continue;
    if (input.sourcePrefs.get(c.sourceId) === "mute") continue;
    const bonus = (input.sourcePrefs.get(c.sourceId) === "boost" ? 0.08 : 0) + (input.affinity.get(c.sourceId) ?? 0);
    out.push({ essayId: c.id, score: exploitScore(input.vectors[i], input.profile, bonus) });
  }
  return out.sort((a, b) => b.score - a.score);
}

