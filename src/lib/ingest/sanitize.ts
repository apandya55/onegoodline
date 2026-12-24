import { parseHTML } from "linkedom";
import sanitizeHtml from "sanitize-html";
import { cleanUrl, urlKey } from "./url";
import { collapse, normalizeTitle } from "./text";

/**
 * Article HTML hygiene. Every byte of third-party HTML passes through here
 * before it is stored, and the stored result is what the reader renders.
 *
 *   1. DOM pre-clean: drop clutter (subscribe boxes, share bars, comment
 *      widgets), fix lazy images, remove tracking pixels and emoji images,
 *      resolve relative URLs, namespace footnote ids, turn embeds into links.
 *   2. sanitize-html with a strict allowlist: no scripts, no inline handlers,
 *      no styles, no iframes, http(s) URLs only.
 *   3. Structure pass: unwrap layout divs, rebuild paragraphs from <br><br>
 *      runs (Paul Graham's essays have no <p> tags), drop empty blocks, number
 *      every top-level block with data-b for resume and passage anchors.
 *   4. A second sanitize pass over the final markup as defence in depth.
 */

export const BLOCK_TAGS = new Set([
  "p",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "pre",
  "ul",
  "ol",
  "dl",
  "figure",
  "table",
  "hr",
]);
export const BLOCK_SELECTOR = [...BLOCK_TAGS].join(",");

const CLUTTER_TOKEN =
  /(^|[-_\s])(subscribe|subscription|subscribe-widget|newsletter|signup|sign-up|share|sharing|sharedaddy|social|promo|related|relatedposts|jp-relatedposts|recommend|recommended|recommendations|comments?|comment-respond|paywall|cta|advert|advertisement|ads?|sponsor|sponsored|popup|modal|button-wrapper|captioned-button|captioned-button-wrap|post-footer|author-box|wp-block-buttons|footnote-hovercard|tags|post-tags|byline-wrapper|subscription-widget-wrap|pencraft)([-_\s]|$)/i;

const CLUTTER_TEXT =
  /^(subscribe( now)?|(be sure to )?subscribe to .{3,90}|share( this( post)?)?|leave a comment|give a gift subscription|get \d+% off.*|upgrade to paid|thanks for reading.{0,160}|sign up.{0,100}|follow (me|us) on.{0,80}|this (post|newsletter|publication) is (free|public|reader-supported).{0,200}|if you (enjoyed|liked|found) this.{0,200}|.{0,40}is a reader-supported publication.{0,160}|support .{0,40} on patreon.{0,80}|become a (paid |free )?(subscriber|member|patron).{0,120}|you'?re currently a free subscriber.{0,200}|read more|continue reading.{0,60}|click here to.{0,80}|discussion about this post|ready for more\??|share this article.{0,40}|listen to this (post|article|essay).{0,60}|related posts?:?|enjoying .{1,40}\? subscribe.{0,80}|filed under.{0,80}|tagged:?.{0,80})$/i;

/** Pitches that sit inside a short paragraph rather than being the whole of it. */
const CLUTTER_INLINE =
  /\b(subscribe (here|now|today|for free|to get (issue|every|our))|(arrives|arriving|begins arriving) with (print )?subscribers|subscribe or unsubscribe|offering paid subscribers|sign up for (my|our|the) newsletter|join \d[\d,]* (other )?(subscribers|readers)|get the newsletter|upgrade to paid)\b/i;

const STRAY_LABEL = /^(published|posted|tags):?$/i;
const STRAY_DATE = /^[a-z]{3,9}\.? \d{1,2},? \d{4}$/i;

function removeClutterBlocks(root: El): number {
  let removed = 0;
  // "Published" and "Tags" printed as paragraphs of their own, with the date that follows.
  for (const el of Array.from(root.querySelectorAll("p")) as El[]) {
    if (!STRAY_LABEL.test(collapse(el.textContent ?? ""))) continue;
    const next = el.nextElementSibling;
    if (next && STRAY_DATE.test(collapse(next.textContent ?? ""))) next.remove();
    el.remove();
    removed++;
  }
  for (const el of Array.from(root.querySelectorAll("p,h2,h3,h4,li,figcaption")) as El[]) {
    const t = collapse(el.textContent ?? "");
    if ((t.length < 260 && CLUTTER_TEXT.test(t)) || (t.length < 320 && CLUTTER_INLINE.test(t))) {
      el.remove();
      removed++;
    }
  }
  return removed;
}

const TRACKER_SRC =
  /(feedburner\.com\/~|pixel\.wp\.com|stats\.wordpress\.com|google-analytics\.com|doubleclick\.net|facebook\.com\/tr|eotrx\.substackcdn\.com|\/open\.php|\/track(ing)?\/|beacon|\/pixel(\.gif|\.png)?(\?|$)|mailchimp\.com\/track|list-manage\.com\/track|gravatar\.com\/avatar|\/1x1\.(gif|png))/i;

const EMBED_HOST = /(youtube\.com|youtu\.be|vimeo\.com|player\.|spotify\.com|soundcloud\.com|twitter\.com|x\.com|codepen\.io)/i;

const ALLOWED_TAGS = [
  ...BLOCK_TAGS,
  "li",
  "dt",
  "dd",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "figcaption",
  "img",
  "a",
  "em",
  "strong",
  "i",
  "b",
  "u",
  "s",
  "del",
  "ins",
  "mark",
  "code",
  "kbd",
  "samp",
  "var",
  "sup",
  "sub",
  "small",
  "abbr",
  "cite",
  "q",
  "br",
  "div",
  "section",
];

const STRICT: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    a: ["href", "title", "id", "name"],
    img: ["src", "alt", "title", "width", "height"],
    th: ["colspan", "rowspan", "scope"],
    td: ["colspan", "rowspan"],
    ol: ["start", "reversed"],
    li: ["value", "id"],
    abbr: ["title"],
    "*": ["id"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: { img: ["http", "https"] },
  allowedSchemesAppliedToAttributes: ["href", "src", "cite"],
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  nonTextTags: [
    "script",
    "style",
    "textarea",
    "option",
    "noscript",
    "svg",
    "math",
    "iframe",
    "button",
    "select",
    "form",
    "canvas",
    "video",
    "audio",
    "object",
    "embed",
    "template",
    "head",
    "title",
  ],
  transformTags: { h1: "h2", b: "strong", i: "em" },
};

const FINAL: sanitizeHtml.IOptions = {
  ...STRICT,
  allowedTags: ALLOWED_TAGS.filter((t) => t !== "div" && t !== "section"),
  allowedAttributes: {
    a: ["href", "title", "id", "target", "rel"],
    img: ["src", "alt", "title", "width", "height", "loading", "decoding", "referrerpolicy"],
    th: ["colspan", "rowspan", "scope"],
    td: ["colspan", "rowspan"],
    ol: ["start", "reversed"],
    li: ["value", "id"],
    abbr: ["title"],
    "*": ["id", "data-b"],
  },
  allowedSchemesAppliedToAttributes: ["href", "src"],
  transformTags: {},
};

type El = Element;

function attrOf(el: El, name: string): string {
  return el.getAttribute(name) ?? "";
}

function largestFromSrcset(srcset: string): string | null {
  let best: { url: string; w: number } | null = null;
  for (const part of srcset.split(/,\s+(?=\S)/)) {
    const [url, size] = part.trim().split(/\s+/);
    if (!url) continue;
    const w = size ? parseFloat(size) : 1;
    if (!best || w > best.w) best = { url, w };
  }
  return best?.url ?? null;
}

function isClutter(el: El): boolean {
  const tag = el.tagName.toLowerCase();
  if (!["div", "section", "aside", "p", "ul", "figure", "footer", "header", "nav", "form", "table", "span"].includes(tag)) {
    return false;
  }
  if (tag === "span") {
    // Spans are inline; only drop the very obvious widget spans.
    return /(^|\s)(share|subscribe|social)(-|\s|$)/i.test(attrOf(el, "class"));
  }
  const tokens = `${attrOf(el, "class")} ${attrOf(el, "id")} ${attrOf(el, "data-component-name")}`;
  if (/footnote|sidenote|caption|image|figure|katex|math|highlight|code/i.test(tokens) && !/subscribe|share/i.test(tokens)) {
    return false;
  }
  return CLUTTER_TOKEN.test(tokens) || /SubscribeWidget|ShareButton|ButtonCreateButton/i.test(tokens);
}

/** Captions built from plain divs would run into the essay as paragraphs, so they become real ones. */
function makeFigures(doc: Document, captions: El[]): void {
  for (const caption of captions) {
    const box = caption.parentElement;
    if (!box || !/(^|[\s_-])caption(-text)?(\s|$)/i.test(attrOf(caption, "class")) || caption.closest("figure") || caption.querySelector("img")) continue;
    const images = Array.from(box.querySelectorAll("img"));
    if (!images.length || collapse(box.textContent ?? "") !== collapse(caption.textContent ?? "")) continue;
    const figure = doc.createElement("figure");
    for (const img of images) figure.appendChild(img);
    const words = doc.createElement("figcaption");
    const parts = Array.from(caption.children);
    words.innerHTML = parts.length && parts.every((p) => p.tagName.toLowerCase() === "p") ? parts.map((p) => p.innerHTML).join(" ") : caption.innerHTML;
    figure.appendChild(words);
    box.replaceWith(figure);
  }
}

/** Step 1: clean a DOM subtree in place. Safe to call on a full page before Readability. */
export function precleanDom(root: ParentNode & Node, baseUrl: string): void {
  const doc = root.ownerDocument ?? (root as unknown as Document);
  const all = (sel: string) => Array.from((root as Element).querySelectorAll(sel)) as El[];

  for (const ns of all("noscript")) {
    // Lazy-load libraries put the real <img> inside <noscript>.
    const html = ns.innerHTML;
    if (/<img/i.test(html)) {
      const holder = doc.createElement("div");
      holder.innerHTML = html;
      const img = holder.querySelector("img");
      const prev = ns.previousElementSibling;
      if (img && !(prev && prev.tagName.toLowerCase() === "img" && attrOf(prev, "src") && !attrOf(prev, "src").startsWith("data:"))) {
        ns.replaceWith(img);
        continue;
      }
    }
    ns.remove();
  }

  for (const el of all("script,style,link,meta,template,form,input,button,select,textarea,svg,canvas,object,embed,video,audio,source,track,dialog")) {
    el.remove();
  }
  // Text for printers and screen readers only, which would read as part of the essay.
  for (const el of all(".undownloaded-image,.screen-reader-text,.sr-only,.visually-hidden")) el.remove();
  makeFigures(doc, all('[class*="caption"]'));

  for (const frame of all("iframe")) {
    const src = cleanUrl(attrOf(frame, "src") || attrOf(frame, "data-src"), baseUrl);
    if (src && EMBED_HOST.test(src)) {
      const p = doc.createElement("p");
      const a = doc.createElement("a");
      a.setAttribute("href", src.replace("/embed/", "/watch?v=").replace("youtube-nocookie.com", "youtube.com"));
      a.textContent = /youtu/.test(src) ? "Watch the embedded video" : "Open the embedded media";
      p.appendChild(a);
      frame.replaceWith(p);
    } else {
      frame.remove();
    }
  }

  for (const el of all("*")) {
    if (el.isConnected === false) continue;
    if (isClutter(el)) el.remove();
  }

  for (const pic of all("picture")) {
    const img = pic.querySelector("img");
    if (img) {
      if (!attrOf(img, "src")) {
        const source = pic.querySelector("source[srcset]");
        const best = source ? largestFromSrcset(attrOf(source, "srcset")) : null;
        if (best) img.setAttribute("src", best);
      }
      pic.replaceWith(img);
    } else {
      pic.remove();
    }
  }

  for (const img of all("img")) {
    const lazy =
      attrOf(img, "data-src") ||
      attrOf(img, "data-lazy-src") ||
      attrOf(img, "data-original") ||
      attrOf(img, "data-orig-file") ||
      attrOf(img, "data-large-file");
    let src = attrOf(img, "src");
    if (lazy && (!src || src.startsWith("data:") || /placeholder|blank|spacer|lazy/i.test(src))) src = lazy;
    if (!src || src.startsWith("data:")) {
      const fromSet = largestFromSrcset(attrOf(img, "srcset") || attrOf(img, "data-srcset"));
      if (fromSet) src = fromSet;
    }
    const resolved = src ? cleanUrlKeepQuery(src, baseUrl) : null;
    const w = parseInt(attrOf(img, "width"), 10);
    const h = parseInt(attrOf(img, "height"), 10);
    const cls = attrOf(img, "class");
    if (/wp-smiley|emoji/i.test(cls) || /s\.w\.org\/images\/core\/emoji/.test(src)) {
      img.replaceWith(doc.createTextNode(attrOf(img, "alt")));
      continue;
    }
    if (!resolved || TRACKER_SRC.test(resolved) || (w > 0 && w <= 3) || (h > 0 && h <= 3)) {
      img.remove();
      continue;
    }
    img.setAttribute("src", resolved);
    for (const a of ["srcset", "sizes", "data-src", "data-srcset", "data-lazy-src", "style", "class"]) img.removeAttribute(a);
  }

  const baseKey = urlKey(baseUrl);
  for (const a of all("a[href]")) {
    const href = attrOf(a, "href").trim();
    if (href.startsWith("#")) {
      // Fetched pages come through here twice, so an address that is already namespaced stays as it is.
      if (!href.startsWith("#s-")) a.setAttribute("href", href.length > 1 ? `#s-${href.slice(1)}` : "#");
      continue;
    }
    if (/^(javascript|data|vbscript):/i.test(href)) {
      a.removeAttribute("href");
      continue;
    }
    let abs: URL | null = null;
    try {
      abs = new URL(href, baseUrl);
    } catch {
      a.removeAttribute("href");
      continue;
    }
    if (abs.hash && urlKey(abs.toString().split("#")[0]) === baseKey) {
      a.setAttribute("href", `#s-${abs.hash.slice(1)}`);
      continue;
    }
    const cleaned = cleanUrl(abs.toString());
    if (cleaned) a.setAttribute("href", cleaned);
    else a.removeAttribute("href");
  }

  for (const el of all("[id]")) {
    const id = attrOf(el, "id");
    if (id && !id.startsWith("s-")) el.setAttribute("id", `s-${id}`);
  }
  for (const el of all("[name]")) {
    if (el.tagName.toLowerCase() === "a" && !el.getAttribute("id")) el.setAttribute("id", `s-${attrOf(el, "name")}`);
  }
}

/** Like cleanUrl but keeps query strings (CDN image URLs need them) and upgrades to https where safe. */
function cleanUrlKeepQuery(raw: string, base: string): string | null {
  try {
    const u = new URL(raw.trim(), base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

function isBlankText(node: Node): boolean {
  return node.nodeType === 3 && !(node.textContent ?? "").trim();
}

function isBr(node: Node | null): boolean {
  return !!node && node.nodeType === 1 && (node as El).tagName.toLowerCase() === "br";
}

/** Split loose inline runs (and <p>s) on double <br> into real paragraphs. */
function paragraphize(container: El, doc: Document): void {
  const nodes = Array.from(container.childNodes);
  let run: Node[] = [];
  const flush = (before: Node | null) => {
    const meaningful = run.some((n) => (n.textContent ?? "").trim() || (n.nodeType === 1 && (n as El).querySelector?.("img")) || (n.nodeType === 1 && (n as El).tagName.toLowerCase() === "img"));
    if (meaningful) {
      const p = doc.createElement("p");
      for (const n of run) p.appendChild(n);
      while (p.firstChild && (isBlankText(p.firstChild) || isBr(p.firstChild))) p.firstChild.remove();
      while (p.lastChild && (isBlankText(p.lastChild) || isBr(p.lastChild))) p.lastChild.remove();
      container.insertBefore(p, before);
    } else {
      for (const n of run) n.parentNode?.removeChild(n);
    }
    run = [];
  };
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.nodeType === 1 && BLOCK_TAGS.has((node as El).tagName.toLowerCase())) {
      flush(node);
      continue;
    }
    if (isBr(node)) {
      let j = i + 1;
      while (j < nodes.length && isBlankText(nodes[j])) j++;
      if (j < nodes.length && isBr(nodes[j])) {
        flush(node);
        for (let k = i; k <= j; k++) nodes[k].parentNode?.removeChild(nodes[k]);
        i = j;
        continue;
      }
    }
    run.push(node);
  }
  flush(null);
}

function splitParagraphsOnDoubleBr(doc: Document, root: El): void {
  for (const p of Array.from(root.querySelectorAll("p")) as El[]) {
    if (!/<br\s*\/?>\s*<br/i.test(p.innerHTML)) continue;
    const holder = doc.createElement("div");
    while (p.firstChild) holder.appendChild(p.firstChild);
    paragraphize(holder, doc);
    const parts = Array.from(holder.childNodes);
    for (const part of parts) p.parentNode?.insertBefore(part, p);
    p.remove();
  }
}

function unwrap(el: El): void {
  const id = el.getAttribute("id");
  const firstEl = el.firstElementChild;
  if (id && firstEl && !firstEl.getAttribute("id")) firstEl.setAttribute("id", id);
  else if (id && el.ownerDocument) {
    // Keep the target alive for footnote links: an empty anchor where the wrapper began.
    const anchor = el.ownerDocument.createElement("a");
    anchor.setAttribute("id", id);
    el.parentNode?.insertBefore(anchor, el);
  }
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  el.remove();
}

export interface CleanResult {
  html: string;
  text: string;
  blocks: string[];
}

/** Steps 2–4. Takes HTML that already went through precleanDom (or raw feed HTML). */
export function finalizeArticleHtml(rawHtml: string, baseUrl: string, title?: string): CleanResult {
  // Pre-clean raw fragments (feed content) the same way as fetched pages.
  const pre = parseHTML(`<!doctype html><html><body><main id="spark-root">${rawHtml.replace(/\0|&#(?:0+|x0+);/gi, "")}</main></body></html>`).document;
  const preRoot = pre.getElementById("spark-root") as El;
  precleanDom(preRoot, baseUrl);

  const strict = sanitizeHtml(preRoot.innerHTML, STRICT);

  const { document } = parseHTML(`<!doctype html><html><body><main id="spark-root">${strict}</main></body></html>`);
  const root = document.getElementById("spark-root") as El;

  // Flatten layout wrappers so blocks sit directly under the root.
  let wrappers = Array.from(root.querySelectorAll("div,section")) as El[];
  while (wrappers.length) {
    for (const w of wrappers) unwrap(w);
    wrappers = Array.from(root.querySelectorAll("div,section")) as El[];
  }

  paragraphize(root, document);
  splitParagraphsOnDoubleBr(document, root);

  // Clutter paragraphs that survived class-based removal ("Thanks for reading X! Subscribe…").
  removeClutterBlocks(root);

  // Remove a leading heading that repeats the title.
  if (title) {
    const first = root.firstElementChild;
    if (first && /^h[2-6]$/i.test(first.tagName) && normalizeTitle(first.textContent ?? "") === normalizeTitle(title)) {
      first.remove();
    }
  }

  // Drop empty blocks (keep those holding images, rules or line breaks inside pre).
  for (const el of Array.from(root.querySelectorAll("p,li,h2,h3,h4,h5,h6,blockquote,figure,figcaption,a,em,strong")) as El[]) {
    if (!el.isConnected) continue;
    if ((el.textContent ?? "").trim()) continue;
    if (el.tagName.toLowerCase() === "a" && el.getAttribute("id")) continue; // footnote targets
    if (el.querySelector("img,hr,br")) {
      if (el.tagName.toLowerCase() === "p" && !el.querySelector("img")) el.remove();
      continue;
    }
    el.remove();
  }
  // Collapse runs of <br> to one.
  for (const br of Array.from(root.querySelectorAll("br")) as El[]) {
    let next = br.nextSibling;
    while (next && isBlankText(next)) next = next.nextSibling;
    if (isBr(next)) br.remove();
  }

  for (const img of Array.from(root.querySelectorAll("img")) as El[]) {
    img.setAttribute("loading", "lazy");
    img.setAttribute("decoding", "async");
    img.setAttribute("referrerpolicy", "no-referrer");
    if (!img.getAttribute("alt")) img.setAttribute("alt", "");
  }
  for (const a of Array.from(root.querySelectorAll("a[href]")) as El[]) {
    if ((a.getAttribute("href") ?? "").startsWith("#")) continue;
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer nofollow");
  }

  unlinkDangling(root);

  // Number top-level blocks: the shared coordinate system for resume, chunks and highlights.
  const blocks: string[] = [];
  let b = 0;
  for (const el of Array.from(root.querySelectorAll(BLOCK_SELECTOR)) as El[]) {
    let parent = el.parentElement;
    let nested = false;
    while (parent && parent !== root) {
      if (BLOCK_TAGS.has(parent.tagName.toLowerCase())) {
        nested = true;
        break;
      }
      parent = parent.parentElement;
    }
    if (nested) continue;
    el.setAttribute("data-b", String(b++));
    blocks.push(collapse(el.textContent ?? ""));
  }

  const html = sanitizeHtml(root.innerHTML, FINAL).trim();
  const text = blocks.filter(Boolean).join("\n\n");
  return { html, text, blocks };
}

/** In-page links whose target was removed upstream become plain text instead of dead links. */
function unlinkDangling(root: El): number {
  const ids = new Set((Array.from(root.querySelectorAll("[id]")) as El[]).map((e) => e.getAttribute("id")));
  let fixed = 0;
  for (const a of Array.from(root.querySelectorAll('a[href^="#"]')) as El[]) {
    const target = (a.getAttribute("href") ?? "").slice(1);
    if (target && ids.has(target)) continue;
    a.removeAttribute("href");
    if (!a.getAttribute("id")) unwrap(a);
    fixed++;
  }
  return fixed;
}

/** Repair already-stored HTML in place (block numbering untouched). */
export function repairStoredHtml(html: string): { html: string; fixed: number } {
  const { document } = parseHTML(`<!doctype html><html><body><main id="spark-root">${html}</main></body></html>`);
  const root = document.getElementById("spark-root") as El;
  const fixed = unlinkDangling(root) + removeClutterBlocks(root);
  return { html: fixed ? sanitizeHtml(root.innerHTML, FINAL).trim() : html, fixed };
}

/** Plain-text view of stored HTML (for verification scripts and tests). */
export function htmlToText(html: string): string {
  return collapse(sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }));
}
