import { describe, expect, it } from "vitest";
import { assertPublicHost, assertPublicUrl, isPrivateAddress } from "@/lib/ingest/ssrf";
import { fetchText } from "@/lib/ingest/fetch";
import { addUrl } from "@/lib/ingest/pipeline";

describe("SSRF guard", () => {
  it.each(["127.0.0.1", "10.0.0.5", "169.254.169.254", "192.168.1.10", "172.16.4.4", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fd12::1", "fc00::1", "fe80::1"])(
    "classifies %s as private",
    (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );
  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700::1111"])("classifies %s as public", (ip) => expect(isPrivateAddress(ip)).toBe(false));

  it.each([
    "http://localhost/feed",
    "http://localhost:3000/api/notes",
    "http://127.0.0.1/",
    "http://10.1.2.3/",
    "http://10.0.0.1/",
    "http://172.16.0.1/",
    "http://[fc00::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://192.168.0.1/",
    "http://[::1]/",
    "http://2130706433/",
    "http://0x7f.0.0.1/",
    "http://printer.local/",
    "file:///etc/passwd",
    "gopher://example.com/",
  ])("blocks %s before any request", (url) => {
    expect(() => assertPublicUrl(url)).toThrow();
  });

  it("blocks hostnames that resolve to loopback", async () => {
    await expect(assertPublicHost("http://localtest.me/")).rejects.toThrow(/private/);
  });

  it("refuses at the fetch layer and at the ingestion entry point", async () => {
    await expect(fetchText("http://127.0.0.1:9/")).rejects.toThrow();
    await expect(addUrl("http://192.168.1.1/article")).rejects.toThrow(/blocked|private/i);
  });

  it("allows ordinary public URLs", () => {
    expect(assertPublicUrl("https://danluu.com/atom.xml").hostname).toBe("danluu.com");
  });
});
