import type { SourceConfig, SourceKind } from "@/db/schema";

export interface SeedSource {
  name: string;
  author?: string;
  siteUrl: string;
  feedUrl: string;
  kind: SourceKind;
  /** A DomainKey, or "auto" for per-essay kNN classification. */
  domain: string;
  config?: SourceConfig;
}

/**
 * The seed corpus. Every URL here was live-tested on 2026-12-14 with
 * `npm run feeds:check`. Pruned during that check (kept here as a record):
 *   - Ribbonfarm RSS (https://www.ribbonfarm.com/feed/): now serves an HTML
 *     page; replaced by the site's sitemap, which still lists the archive.
 *   - Gwern newsletter feed (https://gwern.net/feed): monthly link
 *     newsletters, last issue 2021, rejected wholesale as link roundups;
 *     replaced by gwern.net's sitemap.
 *   - Works in Progress (https://worksinprogress.co/feed): 404; the
 *     magazine's newsletter feed is used instead.
 *   - Roots of Progress blog feed (https://blog.rootsofprogress.org/feed): 404;
 *     the Roots of Progress newsletter feed is used instead.
 *   - New Things Under the Sun (https://www.newthingsunderthesun.com/feed): 403.
 *
 * Fixed-domain sources come first: "auto" sources are classified against them.
 */
export const SEED_SOURCES: SeedSource[] = [
  // Technology
  { name: "Dan Luu", author: "Dan Luu", siteUrl: "https://danluu.com", feedUrl: "https://danluu.com/atom.xml", kind: "rss", domain: "technology", config: { maxItems: 10 } },
  { name: "Ben Kuhn", author: "Ben Kuhn", siteUrl: "https://www.benkuhn.net", feedUrl: "https://www.benkuhn.net/index.xml", kind: "rss", domain: "technology" },
  { name: "Julia Evans", author: "Julia Evans", siteUrl: "https://jvns.ca", feedUrl: "https://jvns.ca/atom.xml", kind: "rss", domain: "technology", config: { minWords: 700 } },

  // Business
  { name: "Paul Graham", author: "Paul Graham", siteUrl: "https://paulgraham.com", feedUrl: "http://www.aaronsw.com/2002/feeds/pgessays.rss", kind: "rss", domain: "business", config: { maxItems: 12 } },
  { name: "Kalzumeus", author: "Patrick McKenzie", siteUrl: "https://www.kalzumeus.com", feedUrl: "https://www.kalzumeus.com/feed/", kind: "rss", domain: "business" },

  // Economics
  { name: "Bits about Money", author: "Patrick McKenzie", siteUrl: "https://www.bitsaboutmoney.com", feedUrl: "https://www.bitsaboutmoney.com/archive/rss/", kind: "rss", domain: "economics" },
  { name: "Noahpinion", author: "Noah Smith", siteUrl: "https://www.noahpinion.blog", feedUrl: "https://www.noahpinion.blog/feed", kind: "rss", domain: "economics", config: { minWords: 900 } },

  // Science
  { name: "Asimov Press", siteUrl: "https://www.asimov.press", feedUrl: "https://www.asimov.press/feed", kind: "rss", domain: "science" },
  { name: "Quanta Magazine", siteUrl: "https://www.quantamagazine.org", feedUrl: "https://www.quantamagazine.org/feed/", kind: "rss", domain: "science", config: { minWords: 900 } },
  { name: "Nautilus", siteUrl: "https://nautil.us", feedUrl: "https://nautil.us/feed/", kind: "rss", domain: "science", config: { minWords: 900 } },

  // Progress
  { name: "Works in Progress", siteUrl: "https://worksinprogress.co", feedUrl: "https://www.worksinprogress.news/feed", kind: "rss", domain: "progress" },
  { name: "Construction Physics", author: "Brian Potter", siteUrl: "https://www.construction-physics.com", feedUrl: "https://www.construction-physics.com/feed", kind: "rss", domain: "progress", config: { minWords: 800 } },
  { name: "Roots of Progress", author: "Jason Crawford", siteUrl: "https://rootsofprogress.org", feedUrl: "https://newsletter.rootsofprogress.org/feed", kind: "rss", domain: "progress", config: { minWords: 600 } },

  // History
  { name: "A Collection of Unmitigated Pedantry", author: "Bret Devereaux", siteUrl: "https://acoup.blog", feedUrl: "https://acoup.blog/feed/", kind: "rss", domain: "history", config: { minWords: 900 } },
  { name: "Age of Invention", author: "Anton Howes", siteUrl: "https://www.ageofinvention.xyz", feedUrl: "https://www.ageofinvention.xyz/feed", kind: "rss", domain: "history" },
  { name: "JSTOR Daily", siteUrl: "https://daily.jstor.org", feedUrl: "https://daily.jstor.org/feed/", kind: "rss", domain: "history", config: { minWords: 600 } },

  // Culture
  { name: "The Public Domain Review", siteUrl: "https://publicdomainreview.org", feedUrl: "https://publicdomainreview.org/rss.xml", kind: "rss", domain: "culture", config: { minWords: 800 } },
  { name: "Mr. and Mrs. Psmith's Bookshelf", siteUrl: "https://www.thepsmiths.com", feedUrl: "https://www.thepsmiths.com/feed", kind: "rss", domain: "culture" },

  // Psychology
  { name: "Experimental History", author: "Adam Mastroianni", siteUrl: "https://www.experimental-history.com", feedUrl: "https://www.experimental-history.com/feed", kind: "rss", domain: "psychology" },
  { name: "Psyche", siteUrl: "https://psyche.co", feedUrl: "https://psyche.co/feed", kind: "rss", domain: "psychology", config: { minWords: 900 } },

  // Philosophy
  { name: "Aeon", siteUrl: "https://aeon.co", feedUrl: "https://aeon.co/feed.rss", kind: "rss", domain: "philosophy", config: { minWords: 1200 } },

  // Thinking
  { name: "Escaping Flatland", author: "Henrik Karlsson", siteUrl: "https://www.henrikkarlsson.xyz", feedUrl: "https://www.henrikkarlsson.xyz/feed", kind: "rss", domain: "thinking" },
  { name: "Nadia Asparouhova", author: "Nadia Asparouhova", siteUrl: "https://nadia.xyz", feedUrl: "https://nadia.xyz/feed.xml", kind: "rss", domain: "thinking" },
  { name: "Farnam Street", siteUrl: "https://fs.blog", feedUrl: "https://fs.blog/feed/", kind: "rss", domain: "thinking", config: { minWords: 700 } },
  { name: "Wait But Why", author: "Tim Urban", siteUrl: "https://waitbutwhy.com", feedUrl: "https://waitbutwhy.com/feed", kind: "rss", domain: "thinking" },
  { name: "Ribbonfarm", author: "Venkatesh Rao", siteUrl: "https://ribbonfarm.com", feedUrl: "https://www.ribbonfarm.com/sitemap.xml", kind: "sitemap", domain: "thinking", config: { include: "^https://ribbonfarm\\.com/\\d{4}/\\d{2}/\\d{2}/[^/]+/?$", sample: "spread", minWords: 800 } },

  // Eclectic: classified per essay
  { name: "Gwern", author: "Gwern Branwen", siteUrl: "https://gwern.net", feedUrl: "https://gwern.net/sitemap.xml", kind: "sitemap", domain: "auto", config: { include: "^https://gwern\\.net/[a-z0-9]+(-[a-z0-9]+)+$", sample: "spread", minWords: 1200, fallbackDomain: "thinking" } },
  { name: "Dynomight", siteUrl: "https://dynomight.net", feedUrl: "https://dynomight.net/feed.xml", kind: "rss", domain: "auto", config: { fallbackDomain: "science" } },
  { name: "Asterisk", siteUrl: "https://asteriskmag.com", feedUrl: "https://asteriskmag.com/feed", kind: "rss", domain: "auto", config: { minWords: 1000, fallbackDomain: "science" } },
  { name: "Astral Codex Ten", author: "Scott Alexander", siteUrl: "https://www.astralcodexten.com", feedUrl: "https://www.astralcodexten.com/feed", kind: "rss", domain: "auto", config: { minWords: 900, fallbackDomain: "psychology" } },
  ...more(),
];

/**
 * The wider library, added 2026-12-15: [domain, name, feed, minimum words]. Each one passed
 * `npm run feeds:check -- --candidates <file>` (real fetch, extraction and quality gate).
 */
function more(): SeedSource[] {
  const rows: Array<[domain: string, name: string, feedUrl: string, minWords: number]> = [
    ["technology", "Simon Willison", "https://simonwillison.net/atom/entries/", 900],
    ["technology", "Martin Fowler", "https://martinfowler.com/feed.atom", 600],
    ["technology", "Paul Butler", "https://paulbutler.org/index.xml", 600],
    ["technology", "Hillel Wayne", "https://buttondown.com/hillelwayne/rss", 600],
    ["technology", "Murat Demirbas", "https://muratbuffalo.blogspot.com/feeds/posts/default", 600],
    ["technology", "Marc Brooker", "https://brooker.co.za/blog/rss.xml", 600],
    ["technology", "The Pragmatic Engineer", "https://blog.pragmaticengineer.com/rss/", 600],
    ["technology", "Understanding AI", "https://www.understandingai.org/feed", 600],
    ["technology", "Benedict Evans", "https://www.ben-evans.com/benedictevans?format=rss", 600],
    ["technology", "Drew DeVault", "https://drewdevault.com/blog/index.xml", 600],
    ["technology", "Armin Ronacher", "https://lucumr.pocoo.org/feed.atom", 600],
    ["technology", "Sean Goedecke", "https://www.seangoedecke.com/rss.xml", 600],
    ["technology", "Interconnects", "https://www.interconnects.ai/feed", 600],
    ["technology", "One Useful Thing", "https://www.oneusefulthing.org/feed", 600],
    ["technology", "Charity Majors", "https://charity.wtf/feed/", 600],
    ["technology", "Will Larson", "https://lethain.com/feeds/", 600],
    ["technology", "Low-tech Magazine", "https://solar.lowtechmagazine.com/posts/index.xml", 600],
    ["technology", "IEEE Spectrum", "https://spectrum.ieee.org/feeds/feed.rss", 900],
    ["technology", "Eli Bendersky", "https://eli.thegreenplace.net/feeds/all.atom.xml", 600],
    ["technology", "Ken Shirriff", "https://www.righto.com/feeds/posts/default", 600],
    ["business", "Not Boring", "https://www.notboring.co/feed", 600],
    ["business", "Lenny's Newsletter", "https://www.lennysnewsletter.com/feed", 600],
    ["business", "Commoncog", "https://commoncog.com/rss/", 600],
    ["business", "Elad Gil", "https://blog.eladgil.com/feed", 600],
    ["business", "Sam Altman", "https://blog.samaltman.com/posts.atom", 600],
    ["business", "Seth Godin", "https://seths.blog/feed/atom/", 400],
    ["business", "Andrew Chen", "https://andrewchen.com/feed/", 600],
    ["business", "The Generalist", "https://www.generalist.com/feed", 600],
    ["business", "David Heinemeier Hansson", "https://world.hey.com/dhh/feed.atom", 600],
    ["business", "First Round Review", "https://review.firstround.com/articles/rss/", 600],
    ["economics", "Apricitas Economics", "https://www.apricitas.io/feed", 600],
    ["economics", "The Overshoot", "https://theovershoot.co/feed", 600],
    ["economics", "Net Interest", "https://www.netinterest.co/feed", 600],
    ["economics", "Of Dollars and Data", "https://ofdollarsanddata.com/feed/", 600],
    ["economics", "Economist Writing Every Day", "https://economistwritingeveryday.com/feed/", 600],
    ["economics", "Conversable Economist", "https://conversableeconomist.com/feed/", 600],
    ["economics", "Global Developments", "https://www.global-developments.org/feed", 600],
    ["economics", "Full Stack Economics", "https://www.fullstackeconomics.com/feed", 600],
    ["economics", "Cullen Roche", "https://disciplinefunds.com/feed/", 600],
    ["science", "Derek Lowe", "https://www.science.org/blogs/pipeline/feed", 600],
    ["science", "Hakai Magazine", "https://hakaimagazine.com/feed/", 600],
    ["science", "Ed Yong", "https://buttondown.com/edyong209/rss", 600],
    ["science", "Shtetl-Optimized", "https://scottaaronson.blog/?feed=rss2", 600],
    ["science", "bioGraphic", "https://www.biographic.com/feed/", 600],
    ["science", "Centauri Dreams", "https://www.centauri-dreams.org/feed/", 600],
    ["science", "The Conversation: Science", "https://theconversation.com/us/technology/articles.atom", 600],
    ["science", "MIT News", "https://news.mit.edu/rss/topic/research", 900],
    ["science", "NeuroLogica", "https://theness.com/neurologicablog/feed/", 600],
    ["science", "Saloni Dattani", "https://www.scientificdiscovery.dev/feed", 600],
    ["science", "Owl Posting", "https://www.owlposting.com/feed", 600],
    ["progress", "Economic Forces", "https://www.economicforces.xyz/feed", 600],
    ["progress", "Institute for Progress", "https://ifp.org/feed/", 600],
    ["progress", "The Great Gender Divergence", "https://www.ggd.world/feed", 600],
    ["progress", "Slow Boring", "https://www.slowboring.com/feed", 600],
    ["progress", "Strong Towns", "https://www.strongtowns.org/journal?format=rss", 600],
    ["progress", "Practical Engineering", "https://practical.engineering/blog?format=rss", 600],
    ["progress", "Pedestrian Observations", "https://pedestrianobservations.com/feed/", 600],
    ["progress", "Statecraft", "https://www.statecraft.pub/feed", 600],
    ["progress", "Hannah Ritchie", "https://www.sustainabilitybynumbers.com/feed", 600],
    ["progress", "Our World in Data", "https://ourworldindata.org/atom.xml", 600],
    ["history", "Res Obscura", "https://resobscura.substack.com/feed", 600],
    ["history", "Medievalists.net", "https://www.medievalists.net/feed/", 800],
    ["history", "The Conversation: History", "https://theconversation.com/us/topics/history-199/articles.atom", 600],
    ["history", "History Workshop", "https://www.historyworkshop.org.uk/feed/", 600],
    ["history", "Damn Interesting", "https://www.damninteresting.com/feed/", 600],
    ["history", "The Scholar's Stage", "https://scholars-stage.org/feed/", 600],
    ["history", "Patrick Wyman", "https://patrickwyman.substack.com/feed", 600],
    ["history", "Contingent Magazine", "https://contingentmagazine.org/feed/", 600],
    ["history", "Engelsberg Ideas", "https://engelsbergideas.com/feed/", 600],
    ["history", "Noema", "https://www.noemamag.com/feed/", 600],
    ["culture", "Literary Hub", "https://lithub.com/feed/", 900],
    ["culture", "The Paris Review Daily", "https://www.theparisreview.org/blog/feed/", 600],
    ["culture", "The Marginalian", "https://www.themarginalian.org/feed/", 600],
    ["culture", "The Honest Broker", "https://www.honest-broker.com/feed", 600],
    ["culture", "The Millions", "https://themillions.com/feed", 600],
    ["culture", "Craig Mod", "https://craigmod.com/index.xml", 600],
    ["culture", "Guernica", "https://www.guernicamag.com/feed/", 600],
    ["culture", "The Pudding", "https://pudding.cool/feed/index.xml", 600],
    ["culture", "The Common Reader", "https://www.commonreader.co.uk/feed", 600],
    ["culture", "Image Journal", "https://imagejournal.org/feed/", 600],
    ["culture", "Electric Literature", "https://electricliterature.com/feed/", 600],
    ["culture", "Biblioklept", "https://biblioklept.org/feed/", 600],
    ["psychology", "Useful Fictions", "https://usefulfictions.substack.com/feed", 600],
    ["psychology", "Nir Eyal", "https://www.nirandfar.com/feed/", 600],
    ["psychology", "Scott Young", "https://www.scotthyoung.com/blog/feed/", 600],
    ["psychology", "Seeds of Science", "https://www.theseedsofscience.pub/feed", 600],
    ["psychology", "Sapiens", "https://www.sapiens.org/feed/", 600],
    ["psychology", "Greater Good", "https://greatergood.berkeley.edu/site/rss/articles", 600],
    ["psychology", "Clearer Thinking", "https://www.clearerthinking.org/blog-feed.xml", 600],
    ["psychology", "Paul Bloom", "https://smallpotatoes.paulbloom.net/feed", 600],
    ["psychology", "Behavioral Scientist", "https://behavioralscientist.org/feed/", 600],
    ["philosophy", "Good Thoughts", "https://rychappell.substack.com/feed", 600],
    ["philosophy", "1000-Word Philosophy", "https://1000wordphilosophy.com/feed/", 600],
    ["philosophy", "Joe Carlsmith", "https://joecarlsmith.com/rss.xml", 600],
    ["philosophy", "The Philosophers' Magazine", "https://philosophersmag.com/feed/", 600],
    ["philosophy", "The Point", "https://thepointmag.com/feed/", 600],
    ["philosophy", "Meaningness", "https://meaningness.com/rss.xml", 600],
    ["philosophy", "The Splintered Mind", "https://schwitzsplinters.blogspot.com/feeds/posts/default", 600],
    ["philosophy", "The Hinternet", "https://www.the-hinternet.com/feed", 600],
    ["thinking", "Cal Newport", "https://calnewport.com/feed/", 600],
    ["thinking", "David Perell", "https://perell.com/feed/", 600],
    ["thinking", "Sasha Chapin", "https://sashachapin.substack.com/feed", 600],
    ["thinking", "Visakan Veerasamy", "https://visakanv.substack.com/feed", 600],
    ["thinking", "Andy Matuschak", "https://andymatuschak.org/feed.xml", 600],
    ["thinking", "Less Wrong Curated", "https://www.lesswrong.com/feed.xml?view=curated-rss", 600],
    ["thinking", "Raptitude", "https://www.raptitude.com/feed/", 600],
    ["thinking", "The Convivial Society", "https://theconvivialsociety.substack.com/feed", 600],
    ["thinking", "Maggie Appleton", "https://maggieappleton.com/rss.xml", 600],
    ["thinking", "Putanumonit", "https://putanumonit.com/feed/", 600],
    ["thinking", "Applied Divinity Studies", "https://applieddivinitystudies.com/atom.xml", 600],
    ["thinking", "Simon Sarris", "https://map.simonsarris.com/feed", 600],
    ["thinking", "James Clear", "https://jamesclear.com/feed", 600],
    ["thinking", "Nate Soares", "https://mindingourway.com/rss/", 600],
    ["auto", "The Conversation: Arts", "https://theconversation.com/us/arts/articles.atom", 600],
    ["auto", "Palladium", "https://www.palladiummag.com/feed/", 600],
    ["auto", "The New Atlantis", "https://www.thenewatlantis.com/feed", 600],
    ["auto", "Yale e360", "https://e360.yale.edu/feed.xml", 600],
    ["auto", "Dwarkesh Patel", "https://www.dwarkesh.com/feed", 600],
    ["auto", "Nintil", "https://nintil.com/rss.xml", 600],
    ["auto", "Freddie deBoer", "https://freddiedeboer.substack.com/feed", 600],
    ["auto", "American Affairs", "https://americanaffairsjournal.org/feed/", 600],
    ["auto", "Rest of World", "https://restofworld.org/feed/latest/", 600],
  ];
  return rows.map(([domain, name, feedUrl, minWords]) => ({
    domain,
    name,
    feedUrl,
    siteUrl: new URL(feedUrl).origin,
    kind: "rss",
    config: domain === "auto" ? { minWords, fallbackDomain: "thinking" } : { minWords },
  }));
}
