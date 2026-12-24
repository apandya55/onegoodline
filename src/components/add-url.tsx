"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";

interface IngestResult {
  kind: "article" | "feed";
  status?: "added" | "exists";
  essayId?: number;
  title?: string;
  created?: boolean;
  source?: { name: string };
}

/** Pull a URL out of whatever a share sheet hands over ("Great read https://…"). */
export function extractUrl(input: string): string | null {
  const m = input.match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0].replace(/[),.;!?]+$/, "") : null;
}

/** Paste a link, get it parsed, cleaned, embedded and open in the reader. */
export function useIngest() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string; href?: string } | null>(null);

  const submit = async (raw: string, onDone?: () => void) => {
    const url = extractUrl(raw.trim()) ?? raw.trim();
    if (!url) return;
    setBusy(true);
    setMessage(null);
    try {
      const r = await api<IngestResult>("/api/ingest", { body: { url } });
      if (r.kind === "feed") {
        setMessage({ ok: true, text: r.created ? `Added the feed “${r.source?.name}”. Its essays are arriving now.` : `“${r.source?.name}” is already a source.`, href: "/taste" });
      } else if (r.essayId) {
        onDone?.();
        router.push(`/essays/${r.essayId}`);
        return;
      }
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "Couldn’t add that link" });
    } finally {
      setBusy(false);
    }
  };
  return { busy, message, submit, setMessage };
}

export function AddUrlDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState("");
  const { busy, message, submit, setMessage } = useIngest();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const close = () => {
    setValue("");
    setMessage(null);
    onClose();
  };

  return (
    <dialog
      ref={ref}
      onClose={close}
      onClick={(e) => e.target === ref.current && close()}
      className="sheet"
      aria-labelledby="add-url-title"
      data-testid="add-url-dialog"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(value, close);
        }}
      >
        <h2 id="add-url-title" className="display text-[1.8rem]">
          Add something to read
        </h2>
        <p className="mt-1 text-[0.9375rem] text-ink-2">An essay link opens in the reader once it’s cleaned up. A feed link adds the whole source.</p>
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          type="url"
          inputMode="url"
          required
          placeholder="https://"
          className="field mt-4"
          aria-label="Essay or feed URL"
          data-testid="quick-add-url"
        />
        {message && (
          <p className={`mt-3 text-[0.9375rem] ${message.ok ? "text-ink-2" : "text-accent"}`} role="status" data-testid="quick-add-result">
            {message.text}{" "}
            {message.href && (
              <Link href={message.href} onClick={close} className="underline underline-offset-4">
                See it in Taste
              </Link>
            )}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn btn-quiet" onClick={close}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !value.trim()} data-testid="quick-add-submit">
            {busy ? "Reading it" : "Add and open"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
