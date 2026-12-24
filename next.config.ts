import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

// Scraped essays are sanitised at ingest; the CSP is a second line of defence.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: http: data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  serverExternalPackages: ["@electric-sql/pglite", "postgres", "@huggingface/transformers", "onnxruntime-node", "sharp", "linkedom", "web-push"],
  // transformers.js loads onnxruntime-node dynamically, so the tracer can't see it. Ship the
  // JS plus only this platform's native binary (all platforms would add ~280 MB).
  outputFileTracingIncludes: {
    "/**": [
      "./drizzle/**/*",
      "./src/assets/**/*",
      "./content/classics.json",
      "./node_modules/onnxruntime-common/**/*",
      "./node_modules/onnxruntime-node/package.json",
      "./node_modules/onnxruntime-node/dist/**/*",
      `./node_modules/onnxruntime-node/bin/napi-v*/${process.platform}/${process.arch}/**/*`,
    ],
  },
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          ...(isProd ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }, { key: "Service-Worker-Allowed", value: "/" }] },
    ];
  },
};

export default nextConfig;
