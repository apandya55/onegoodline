/**
 * The corpus is organised into broad intellectual domains. Seed sources carry a
 * fixed domain; eclectic sources ("auto") get a domain per essay by k-nearest
 * neighbours over the fixed-domain essays (see ingest/classify.ts).
 */
export const DOMAINS = {
  technology: { label: "Technology", blurb: "Software, systems and the craft of engineering" },
  business: { label: "Business", blurb: "Startups, companies and how work gets done" },
  economics: { label: "Economics", blurb: "Markets, money and policy" },
  science: { label: "Science", blurb: "Biology, physics and how discovery works" },
  progress: { label: "Progress", blurb: "Industry, infrastructure and why things get built" },
  history: { label: "History", blurb: "How the past actually worked" },
  culture: { label: "Culture", blurb: "Books, art and the life of ideas" },
  psychology: { label: "Psychology", blurb: "Minds, behaviour and wellbeing" },
  philosophy: { label: "Philosophy", blurb: "Ethics, knowledge and meaning" },
  thinking: { label: "Thinking", blurb: "How to learn, write, decide and live" },
} as const;

export type DomainKey = keyof typeof DOMAINS;
export const DOMAIN_KEYS = Object.keys(DOMAINS) as DomainKey[];

export function isDomainKey(value: string): value is DomainKey {
  return value in DOMAINS;
}

export function domainLabel(key: string): string {
  return isDomainKey(key) ? DOMAINS[key].label : key;
}
