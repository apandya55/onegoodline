"use client";

import { useState } from "react";
import { shareLine, type ShareLine } from "@/lib/share-card";

/** Turns a kept line into a picture to send or save. */
export function ShareButton({ line, className = "" }: { line: ShareLine; className?: string }) {
  const [state, setState] = useState<"idle" | "busy" | "saved" | "failed">("idle");
  const go = async () => {
    setState("busy");
    try {
      setState((await shareLine(line)) === "saved" ? "saved" : "idle");
    } catch {
      setState("failed");
    }
  };
  return (
    <button type="button" className={className} onClick={() => void go()} disabled={state === "busy"} data-testid="share-line">
      <span aria-live="polite">{state === "saved" ? "Image saved" : state === "failed" ? "Couldn’t make it. Try again" : "Share as an image"}</span>
    </button>
  );
}
