"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { isSlashShortcut, nextSegmentIndex } from "./keyboard";
import { Kbd, type ForcedState } from "./button";

/**
 * Search field with the "/" hint. With `slashShortcut`, a plain "/" anywhere on the page (not while typing or in a
 * dialog) focuses it; `showHint` shows the key without listening. The label is required and read by screen readers; the placeholder is only a hint.
 */
export const SearchField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label: string; slashShortcut?: boolean; showHint?: boolean; forceState?: ForcedState; className?: string }>(
  function SearchField({ label, slashShortcut = false, showHint = slashShortcut, forceState, className, ...props }, ref) {
    const input = useRef<HTMLInputElement>(null);
    useImperativeHandle(ref, () => input.current!, []);
    useEffect(() => {
      if (!slashShortcut) return;
      const onKey = (event: globalThis.KeyboardEvent) => {
        if (!isSlashShortcut(event) || !input.current || input.current.disabled) return;
        event.preventDefault();
        input.current.focus();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [slashShortcut]);
    return <label className={cn("fm-search", className)} data-force={forceState}>
      <Search aria-hidden="true" />
      <span className="fm-sr">{label}</span>
      <input ref={input} type="search" autoComplete="off" {...props} aria-keyshortcuts={slashShortcut ? "/" : undefined} />
      {showHint && <Kbd>/</Kbd>}
    </label>;
  });

/** A filter or category chip. `selected` sets aria-pressed (a toggle); use `current` for navigation chips. */
export function Chip({ selected, current, forceState, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { selected?: boolean; current?: boolean; forceState?: ForcedState }) {
  return <button type="button" {...props} aria-pressed={selected === undefined ? undefined : selected} aria-current={current ? "true" : undefined}
    data-force={forceState} className={cn("fm-chip", className)} />;
}

export function ChipGroup({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div role="group" aria-label={label} className={cn("fm-chips", className)}>{children}</div>;
}

export type Segment<T extends string> = { value: T; label: ReactNode; disabled?: boolean };

/** Mutually exclusive options (Headlines / Bullets / Full text). A radio group: one tab stop, arrows move and select. */
export function SegmentedControl<T extends string>({ label, options, value, onChange, forceState, className }: {
  label: string; options: readonly Segment<T>[]; value: T; onChange: (value: T) => void; forceState?: { value: T; state: ForcedState }; className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(0, options.findIndex(o => o.value === value));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = nextSegmentIndex(index, event.key, options.map(o => !!o.disabled));
    if (next === index) return;
    event.preventDefault();
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return <div role="radiogroup" aria-label={label} className={cn("fm-segmented", className)} onKeyDown={onKeyDown}>
    {options.map((o, i) => <button key={o.value} ref={el => { refs.current[i] = el; }} type="button" role="radio" aria-checked={o.value === value}
      tabIndex={o.value === value ? 0 : -1} disabled={o.disabled} data-force={forceState?.value === o.value ? forceState.state : undefined}
      className="fm-segment" onClick={() => onChange(o.value)}>{o.label}</button>)}
  </div>;
}
