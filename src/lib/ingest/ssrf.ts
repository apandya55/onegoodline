import dns from "node:dns";
import net from "node:net";

/**
 * SSRF guard for every outbound fetch the ingestion pipeline makes.
 *
 * Two layers:
 *   1. assertPublicUrl() rejects non-http(s) schemes, local hostnames and IP
 *      literals in private ranges, before any request and on every redirect hop.
 *   2. guardedLookup() is installed as the socket's DNS lookup, so the address
 *      actually connected to is checked. That closes DNS rebinding (a name that
 *      resolves publicly when checked and privately when connected).
 *
 * Self-hosters who want intranet feeds can set ALLOW_PRIVATE_FETCH=1.
 */

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedUrlError";
  }
}

function allowPrivate(): boolean {
  return process.env.ALLOW_PRIVATE_FETCH === "1";
}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const V4_BLOCKS: Array<[string, number]> = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata (169.254.169.254)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
];

function isPrivateV4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (ipv4ToInt(base) & mask);
  });
}

function expandV6(ip: string): number[] {
  let addr = ip.toLowerCase().split("%")[0];
  // Rewrite a trailing dotted IPv4 (::ffff:127.0.0.1) as two hex groups.
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(addr);
  if (v4) {
    const n = ipv4ToInt(v4[1]);
    addr = addr.slice(0, -v4[1].length) + `${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const parts = addr.split("::");
  const head = parts[0] ? parts[0].split(":") : [];
  const tail = parts.length > 1 && parts[1] ? parts[1].split(":") : [];
  const fill = parts.length > 1 ? Math.max(0, 8 - head.length - tail.length) : 0;
  return [...head, ...Array<string>(fill).fill("0"), ...tail].slice(0, 8).map((x) => parseInt(x, 16) || 0);
}

function isPrivateV6(ip: string): boolean {
  const g = expandV6(ip);
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  // IPv4-mapped (::ffff:a.b.c.d) and NAT64 (64:ff9b::a.b.c.d): judge the embedded IPv4.
  const embedded = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return isPrivateV4(embedded);
  if (g[0] === 0x64 && g[1] === 0xff9b) return isPrivateV4(embedded);
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return isPrivateV4(ip);
  if (kind === 6) return isPrivateV6(ip);
  return true; // not an IP at all: refuse rather than guess
}

const LOCAL_HOSTNAME = /^(localhost|localhost\.localdomain|ip6-localhost|ip6-loopback|broadcasthost)$|\.(localhost|local|internal|intranet|lan|home|corp|localdomain)$/i;

/** Throws BlockedUrlError unless the URL is http(s) on a public host. Does not resolve DNS. */
export function assertPublicUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedUrlError("Not a valid URL");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new BlockedUrlError("Only http and https URLs can be added");
  if (u.username || u.password) throw new BlockedUrlError("URLs with credentials are not allowed");
  if (allowPrivate()) return u;
  // WHATWG URL already normalises 2130706433, 0x7f.1 and friends to dotted IPv4.
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (LOCAL_HOSTNAME.test(host)) throw new BlockedUrlError("Local and internal hostnames are blocked");
  if (net.isIP(host) && isPrivateAddress(host)) throw new BlockedUrlError("Private and reserved IP addresses are blocked");
  if (u.port && !["80", "443", "8080", "8443"].includes(u.port)) throw new BlockedUrlError("Only standard web ports are allowed");
  return u;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** dns.lookup drop-in that fails when any resolved address is private. Used by the socket itself. */
export function guardedLookup(hostname: string, options: dns.LookupOptions, callback: LookupCallback): void {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const list = addresses as dns.LookupAddress[];
    if (!allowPrivate()) {
      const bad = list.find((a) => isPrivateAddress(a.address));
      if (bad) {
        const e = new BlockedUrlError(`${hostname} resolves to a private address`) as NodeJS.ErrnoException;
        e.code = "EBLOCKED";
        return callback(e, []);
      }
    }
    if (options.all) return callback(null, list);
    const first = list[0];
    if (!first) return callback(Object.assign(new Error(`No address for ${hostname}`), { code: "ENOTFOUND" }), []);
    callback(null, first.address, first.family);
  });
}

/** Resolve and check a URL's host: for validating user input before queuing work. */
export async function assertPublicHost(raw: string): Promise<URL> {
  const u = assertPublicUrl(raw);
  if (allowPrivate()) return u;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return u;
  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(host, { all: true });
  } catch {
    throw new BlockedUrlError(`Could not resolve ${host}`);
  }
  if (addresses.some((a) => isPrivateAddress(a.address))) throw new BlockedUrlError(`${host} resolves to a private address`);
  return u;
}
