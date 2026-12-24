import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Instrument_Sans, JetBrains_Mono, Literata } from "next/font/google";
import { AppChrome, Wordmark } from "@/components/app-chrome";
import { APP_NAME, siteUrl, TAGLINE } from "@/lib/brand";
import "./globals.css";

// Essays and kept lines are set in Literata, everything else in Instrument Sans.
const literata = Literata({ subsets: ["latin"], variable: "--font-literata", style: ["normal", "italic"], axes: ["opsz"], display: "swap" });
const instrument = Instrument_Sans({ subsets: ["latin"], axes: ["wdth"], variable: "--font-instrument", display: "swap" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap", preload: false });

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: `${APP_NAME}: ${TAGLINE}`, template: `%s | ${APP_NAME}` },
  description: TAGLINE,
  manifest: "/manifest.json",
  applicationName: APP_NAME,
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "default" },
  openGraph: { siteName: APP_NAME, type: "website", images: [{ url: "/og/0", width: 1200, height: 630 }] },
  twitter: { card: "summary_large_image" },
  icons: { icon: [{ url: "/icons/icon-192.png", sizes: "192x192" }, { url: "/icon.svg", type: "image/svg+xml" }], apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };

// Before first paint: tell the server the reader's time zone, and apply their paper (or the system's dark mode).
const themeScript = `try{document.cookie="tz="+encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)+";path=/;max-age=31536000;samesite=lax"}catch(e){}try{var p=JSON.parse(localStorage.getItem('onegoodline:prefs')||'{}');var t=p.theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.dataset.theme=t;var c={dark:'#131417',light:'#ffffff',paper:'#f5f0e4'}[t];var m=document.querySelector('meta[name="theme-color"]');if(m&&c)m.setAttribute('content',c)}catch(e){}`;

function FirstPaint() {
  return (
    <div className="border-b border-rule">
      <div className="mx-auto flex h-14 max-w-6xl items-center px-5">
        <Wordmark />
      </div>
    </div>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" className={`${literata.variable} ${instrument.variable} ${jetbrains.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh bg-bg text-ink">
        <Suspense fallback={<FirstPaint />}>
          <AppChrome>{children}</AppChrome>
        </Suspense>
      </body>
    </html>
  );
}
