"use client";

import { useState } from "react";
import { coverStyle } from "@/lib/cover";

/** The real jacket from Open Library when there is one, otherwise a one-ink cover. */
export function BookCover({ title, author, coverId, domain = "philosophy", className = "" }: { title: string; author: string; coverId?: number | null; domain?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (coverId && !failed) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={`https://covers.openlibrary.org/b/id/${coverId}-M.jpg`} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`thumb shrink-0 !rounded-[3px] ${className}`} />;
  }
  return (
    <span aria-hidden style={coverStyle(domain)} className={`cover flex shrink-0 flex-col justify-between overflow-hidden !rounded-[3px] p-3 pl-4 ${className}`}>
      <span className="display text-[0.95rem]">{title}</span>
      <span className="text-[0.625rem] leading-tight opacity-85">{author}</span>
    </span>
  );
}
