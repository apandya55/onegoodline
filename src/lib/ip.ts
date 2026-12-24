import { getIP } from "better-auth/api";

/**
 * Where the visitor's address comes from. Only headers the host's own edge overwrites are safe: Render sits behind
 * Cloudflare, so anything else there could have been typed in by the visitor to dodge the rate limits.
 */
export const IP_HEADERS = process.env.RENDER ? ["cf-connecting-ip"] : ["fly-client-ip", "x-real-ip", "x-forwarded-for"];

/** The same reading of the address better-auth uses for sign-in: IPv6 is grouped by /64, since one home or phone holds a whole /64. */
export const visitorIp = (headers: Headers): string => getIP(headers, { advanced: { ipAddress: { ipAddressHeaders: IP_HEADERS } } }) ?? "unknown";
