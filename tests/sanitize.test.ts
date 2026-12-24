import { describe, expect, it } from "vitest";
import { extractFromPage } from "@/lib/ingest/extract";
import { finalizeArticleHtml } from "@/lib/ingest/sanitize";
import { assessQuality } from "@/lib/ingest/quality";

const BASE = "https://example.com/posts/essay/";

describe("article sanitising", () => {
  it("strips scripts, handlers, styles, iframes and javascript: links", () => {
    const { html } = finalizeArticleHtml(
      `<p onclick="alert(1)" style="color:red">Hello <a href="javascript:alert(1)">x</a></p><script>alert(1)</script><iframe src="https://evil.example"></iframe><img src=x onerror=alert(1)><svg><circle/></svg><p>More text here</p>`,
      BASE,
    );
    expect(html).not.toMatch(/<script|onclick|onerror|style=|javascript:|<iframe|<svg/i);
    expect(html).toContain("Hello");
  });

  it("resolves relative images, drops tracking pixels, rebuilds <br><br> paragraphs, numbers blocks", () => {
    const { html, blocks } = finalizeArticleHtml(
      `<div><font>First paragraph of an old-school essay.<br><br>Second paragraph.<br><br>Third.</font></div><img src="/img/a.png"><img src="https://feeds.feedburner.com/~r/x/~4/abc" width="1" height="1"><p>Subscribe now</p>`,
      BASE,
    );
    expect(html).toContain('src="https://example.com/img/a.png"');
    expect(html).not.toContain("feedburner");
    expect(html).not.toMatch(/Subscribe now/);
    expect(blocks.slice(0, 3)).toEqual(["First paragraph of an old-school essay.", "Second paragraph.", "Third."]);
    expect(html).toMatch(/<p data-b="0">/);
  });

  it("keeps footnote anchors inside the page", () => {
    const { html } = finalizeArticleHtml(`<p>Claim<sup><a href="#fn1">1</a></sup></p><ol><li id="fn1">Source <a href="${BASE}#ref1">back</a></li></ol>`, BASE);
    expect(html).toContain('href="#s-fn1"');
    expect(html).toContain('id="s-fn1"');
    // #ref1 has no target in the page, so it becomes plain text instead of a dead link
    expect(html).not.toContain("#s-ref1");
    expect(html).toContain("Source back");
  });

  it("keeps back-links whose target exists", () => {
    const { html } = finalizeArticleHtml(`<p>Claim<sup id="ref1"><a href="#fn1">1</a></sup></p><ol><li id="fn1">Source <a href="#ref1">back</a></li></ol>`, BASE);
    expect(html).toContain('href="#s-ref1"');
    expect(html).toContain('id="s-ref1"');
  });
});

describe("pages that keep parts of an essay in odd places", () => {
  const long = "A sentence long enough to count as part of the essay itself, repeated so that it is found. ".repeat(6);
  const page = `<html><head><title>T</title></head><body><header><p class="byline">By <a href="/x">Ada Writer</a></p></header>
    <main><p>${long}<sup><a id="ref1" href="#fn1">1</a></sup></p>
    <div class="essay__image"><div><img src="/a.jpg"><span class="undownloaded-image">Scroll through the whole page</span></div><div class="essay__image__caption"><p>A drawing, 1514.</p></div></div>
    <p>${long}</p><p>${long}</p><p>Published</p><p>July 1, 2020</p></main>
    <footer><div class="collapsed"><ol><li id="fn1">The note.</li><li id="fn2">Never mentioned.</li></ol></div></footer></body></html>`;
  const found = extractFromPage(page, BASE)!;
  const { html, blocks } = finalizeArticleHtml(found.contentHtml, BASE, "T");

  it("finds the author printed above the text", () => expect(found.byline).toContain("Ada Writer"));
  it("makes a caption a caption, without the note for printers", () => {
    expect(html).toMatch(/<figure[^>]*><img[^>]*\/?><figcaption>A drawing, 1514\.<\/figcaption><\/figure>/);
    expect(html).not.toContain("Scroll through");
  });
  it("brings back the notes the text points to, with links that work both ways round", () => {
    expect(html).toContain('href="#s-fn1"');
    expect(html).toContain('id="s-fn1"');
    expect(html).not.toContain("Never mentioned");
  });
  it("drops a date printed as a paragraph", () => expect(blocks.join(" ")).not.toMatch(/Published|July 1, 2020/));
});

describe("quality gate", () => {
  const text = (n: number) => Array.from({ length: n }, () => "word").join(" ");
  it("rejects stubs, roundups and paywalls", () => {
    expect(assessQuality({ title: "A thought", text: text(200), html: "", wordCount: 200 })).toMatchObject({ ok: false, reason: "too-short" });
    expect(assessQuality({ title: "Links for November", text: text(900), html: "", wordCount: 900 })).toMatchObject({ ok: false, reason: "link-roundup" });
    expect(assessQuality({ title: "Essay", text: text(900) + " This post is for paid subscribers", html: "", wordCount: 905 })).toMatchObject({ ok: false, reason: "paywalled" });
    expect(assessQuality({ title: "Essay", text: text(900), html: "", wordCount: 900 }).ok).toBe(true);
  });
});
