/** The bookmark under a cover. */
export function SaveButton({ title, saved, onSave }: { title: string; saved: boolean; onSave: () => void }) {
  return (
    <button type="button" onClick={onSave} aria-pressed={saved} aria-label={`${saved ? "Remove from saved" : "Save"}: ${title}`} className="-mr-2.5 -mt-2.5 grid h-11 w-11 shrink-0 place-items-center text-muted hover:text-ink aria-pressed:text-ink">
      <svg width="19" height="19" viewBox="0 0 24 24" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden>
        <path d="M6.500 4.500h11v15.500L12 16l-5.500 4z" />
      </svg>
    </button>
  );
}
