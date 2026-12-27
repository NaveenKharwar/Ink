import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useWide } from "../lib/layout";
import { ChevronIcon } from "./icons";

export type DropdownOption<T extends string> = { value: T; label: string; hint?: string };

type Props<T extends string> = {
  /** What the choice is, for screen readers ("Language"). */
  label: string;
  tourTarget?: string;
  value: T | null;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  /** Opens above the button (a bar at the bottom) or below it (a bar at the top). */
  placement?: "up" | "down";
  /** Which edge of the button the list lines up with. */
  align?: "start" | "end";
  /** What the button shows; the chosen option's label when not given. */
  display?: ReactNode;
  abbreviation?: string;
  /** Return focus to the trigger button after picking an option (false when the action focuses the editor). */
  restoreFocusOnPick?: boolean;
  /** Pill shape for the desktop floating toolbar. */
  pill?: boolean;
};

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

// Ink's choice control: a quiet button with the current choice and a small chevron
// that opens a rich popover anchored to the button (portaled to body so overflow containers
// never clip it) on both desktop and phone.
export function Dropdown<T extends string>({
  label,
  tourTarget,
  value,
  options,
  onChange,
  placement = "up",
  align = "end",
  display,
  abbreviation,
  restoreFocusOnPick = true,
  pill = false
}: Props<T>) {
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number; above: boolean } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const chosen = options.find((o) => o.value === value);
  const hasHints = options.some((o) => Boolean(o.hint));
  const minW = hasHints ? (wide ? 232 : 216) : 148;

  // Position the portaled popover relative to the trigger button and keep it inside the viewport.
  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    const update = () => {
      const btn = button.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const vw = window.visualViewport?.width ?? window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const vLeft = window.visualViewport?.offsetLeft ?? 0;
      const vTop = window.visualViewport?.offsetTop ?? 0;
      const edge = 8;
      const popW = Math.min(minW, vw - 2 * edge);
      const above = placement === "up" ? rect.top - vTop > 180 : rect.bottom - vTop > vh - 160;
      const rawLeft = align === "end" ? rect.right - popW : rect.left;
      const left = Math.max(vLeft + edge, Math.min(rawLeft, vLeft + vw - popW - edge));
      const top = above ? rect.top - 8 : rect.bottom + 8;
      setCoords({ top, left, width: popW, above });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, placement, align, minW]);

  const shut = () => {
    setOpen(false);
    button.current?.focus();
  };

  // Opening lands on the current choice; clicking outside or pressing Escape closes it.
  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      const target =
        list.current?.querySelector<HTMLElement>("[aria-selected='true']") ??
        list.current?.querySelector<HTMLElement>("[role='option']");
      target?.focus();
    });
    const close = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrap.current?.contains(target) || list.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      shut();
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const pick = (next: T) => {
    setOpen(false);
    if (next !== value) onChange(next);
    if (restoreFocusOnPick || next === value) button.current?.focus();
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
    else if (e.key === "Tab") setOpen(false);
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
        className={`flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 text-left outline-none transition-colors duration-150 hover:bg-row-hover hover:text-ink focus:bg-row-hover focus:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent motion-reduce:transition-none ${
          wide ? "py-2" : "min-h-11 py-2.5"
        } ${selected ? "bg-surface-hover text-ink" : "text-ink/85"}`}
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
        data-tour={tourTarget}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${label}: ${chosen?.label ?? value ?? "Choose"}${abbreviation ? `, ${abbreviation}` : ""}`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={`touch-44 flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap border-0 px-2.5 text-[14px] transition-colors duration-150 motion-reduce:transition-none ${
          pill ? "rounded-full" : "rounded-md"
        } ${focusRing} ${
          open ? "bg-surface-hover text-ink" : "bg-transparent text-ink/80 hover:bg-row-hover hover:text-ink"
        }`}
      >
        <span>{display ?? chosen?.label ?? value ?? "Choose"}</span>
        <span className="text-ink-muted">
          <ChevronIcon size={12} up={placement === "up" ? !open : open} />
        </span>
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={list}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={label}
            onKeyDown={onListKey}
            style={{ top: coords.top, left: coords.left, minWidth: coords.width }}
            className={`fixed z-50 flex max-w-[calc(100vw-16px)] flex-col gap-1 rounded-panel border border-line-strong bg-surface p-1.5 shadow-[var(--shadow-menu)] ${
              coords.above ? "-translate-y-full" : ""
            }`}
          >
            {optionRows}
          </div>,
          document.body
        )}
    </div>
  );
}
