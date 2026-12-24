/** The kept line, on its own: a small ribbon that inherits the text colour. */
export function LineMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 24" fill="none" stroke="currentColor" strokeWidth="6.5" strokeLinecap="round" className={className} aria-hidden>
      <path d="M4 12c8 0 8-7.500 16-7.500S30 19.500 38 19.500c4 0 5-3 6-5.500" />
    </svg>
  );
}

/** The logo: a ruled page with one good line. Same drawing as public/icon.svg. */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" fill="none" strokeLinecap="round" className={className} aria-hidden>
      <rect width="512" height="512" rx="104" fill="#2338bd" />
      <path d="M84 88C146 88 142 71 196 71S260 101 318 101S376 88 428 88M84 172C146 172 142 110 196 110S260 222 318 222S376 172 428 172M84 340C146 340 142 278 196 278S260 390 318 390S376 340 428 340M84 424C146 424 142 407 196 407S260 437 318 437S376 424 428 424" stroke="#7f92f0" strokeWidth="16" />
      <path d="M84 256C146 256 142 160 196 160S260 333 318 333S376 256 428 256" stroke="#ffb38c" strokeWidth="46" />
    </svg>
  );
}
