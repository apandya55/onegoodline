"use client";

/** A titled block of settings. */
export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-4 border-t border-rule py-8 sm:grid-cols-[11rem_1fr]">
      <h2 className="font-semibold">{title}</h2>
      <div className="max-w-md">{children}</div>
    </section>
  );
}

export function Switch({ checked, onChange, label, hint, testId, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; hint?: React.ReactNode; testId?: string; disabled?: boolean }) {
  return (
    <label className="flex cursor-pointer items-start gap-4">
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        {hint && <span className="mt-1 block text-[0.875rem] text-ink-2">{hint}</span>}
      </span>
      <span className="relative mt-0.5 shrink-0">
        <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0" data-testid={testId} />
        <span className="block h-7 w-12 rounded-full bg-rule-strong transition-colors duration-150 peer-checked:bg-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:opacity-40" />
        <span className="pointer-events-none absolute left-1 top-1 h-5 w-5 rounded-full bg-raised transition-transform duration-150 peer-checked:translate-x-5" />
      </span>
    </label>
  );
}
