import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useWide } from "../lib/layout";
import { ChevronIcon } from "./icons";

export type DropdownOption<T extends string> = { value: T; label: string; hint?: string };

type Props<T extends string> = {
  /** What the choice is, for screen readers ("Language"). */
  label: string;
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  /** Opens above the button (a bar at the bottom) or below it (a bar at the top). */
  placement?: "up" | "down";
  /** Which edge of the button the list lines up with. */
  align?: "start" | "end";
  /** What the button shows; the chosen option's label when not given. */
  display?: ReactNode;
};

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

// Ink's choice control: a quiet button with the current choice and a small chevron
// that opens a rich popover anchored to the button on both desktop and phone.
// Keyboard: Enter, Space or arrow keys open it on the current choice; arrows, Home and End
// move; Enter or Space picks; Escape or Tab closes it.
export function Dropdown<T extends string>({ label, value, options, onChange, placement = "up", align = "end", display }: Props<T>) {
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const chosen = options.find((o) => o.value === value);
  const hasHints = options.some((o) => Boolean(o.hint));

  // Opening lands on the current choice; clicking outside closes it.
  useEffect(() => {
    if (!open) return;
    const target =
      list.current?.querySelector<HTMLElement>("[aria-selected='true']") ??
      list.current?.querySelector<HTMLElement>("[role='option']");
    target?.focus();
    const close = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrap.current?.contains(target) || list.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const shut = () => {
    setOpen(false);
    button.current?.focus();
  };
  const pick = (next: T) => {
    if (next !== value) onChange(next);
    shut();
  };

  const onListKey = (e: React.KeyboardEvent) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[role='option']") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const move = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(items.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      shut();
    } else if (e.key === "Tab") setOpen(false);
  };

  const optionRows = options.map((o) => {
    const selected = o.value === value;
    return (
      <div
        key={o.value}
        role="option"
        tabIndex={-1}
        aria-selected={selected}
        onClick={() => pick(o.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            pick(o.value);
          }
        }}
        className={`flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 text-left outline-none transition-colors duration-150 hover:bg-surface-hover hover:text-ink focus:bg-surface-hover focus:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent motion-reduce:transition-none ${
          wide ? "py-2" : "min-h-11 py-2.5"
        } ${selected ? "bg-surface-hover/60 text-ink" : "text-ink/80"}`}
      >
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[13px] leading-4 ${selected ? "font-semibold" : "font-medium"}`}>{o.label}</span>
          {o.hint && <span className="mt-0.5 block truncate text-[11px] leading-3.5 text-ink-muted">{o.hint}</span>}
        </span>
        {selected && (
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="shrink-0 text-accent"
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        )}
      </div>
    );
  });

  return (
    <div ref={wrap} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${label}: ${chosen?.label ?? value}`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={`touch-44 flex h-9 cursor-pointer items-center gap-1.5 rounded-md border-0 px-2.5 text-[14px] transition-colors duration-150 motion-reduce:transition-none ${focusRing} ${
          open ? "bg-surface-hover text-ink" : "bg-transparent text-ink/75 hover:bg-surface-hover hover:text-ink"
        }`}
      >
        <span>{display ?? chosen?.label ?? value}</span>
        <span className="text-ink-muted">
          <ChevronIcon size={12} up={placement === "up" ? !open : open} />
        </span>
      </button>

      {open && (
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          onKeyDown={onListKey}
          className={`absolute z-30 flex flex-col gap-1 max-w-[calc(100vw-16px)] rounded-panel border border-line-strong bg-surface p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.10)] [[data-theme='dark']_&]:shadow-[0_8px_24px_rgba(0,0,0,0.45)] ${
            hasHints ? (wide ? "min-w-[232px]" : "min-w-[216px]") : "min-w-[136px]"
          } ${placement === "up" ? "bottom-full mb-2" : "top-full mt-2"} ${align === "end" ? "right-0" : "left-0"}`}
        >
          {optionRows}
        </div>
      )}
    </div>
  );
}
