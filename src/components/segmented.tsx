"use client";

import { useId } from "react";

/** A radio group that looks like one control. */
export function Segmented<T extends string>({ label, options, value, onChange, data, testId, className = "" }: {
  label: string;
  options: ReadonlyArray<{ key: T; label: string; note?: string }>;
  value: T | null;
  onChange: (v: T) => void;
  /** Attribute name put on each option, e.g. "window" for data-window. */
  data?: string;
  testId?: string;
  className?: string;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={`segments ${className}`} data-testid={testId}>
      {options.map((o) => (
        <label key={o.key} {...(data ? { [`data-${data}`]: o.key } : {})} data-checked={value === o.key}>
          <input type="radio" name={name} value={o.key} checked={value === o.key} onChange={() => onChange(o.key)} className="sr-only" />
          <span className="tnum whitespace-nowrap">
            {o.label}
            {o.note && <span className="block text-[0.75rem] font-normal">{o.note}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}
