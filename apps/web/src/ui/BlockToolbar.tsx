import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { BlockAlignment } from "@ink/schemas";
import { AlignmentControl, AlignmentIcon } from "./AlignmentControl";
import { ActionChip } from "./ActionPill";
import { Button } from "./Button";

export function BlockToolIcon({ kind }: { kind: "resize" | "reset" | "remove" | "controls" | "replace" }) {
  const paths = {
    resize: "M8 4H4v4m8 8h4v-4M4 4l4.5 4.5m7.5 7.5-4.5-4.5",
    reset: "M7 4 4 7l3 3M4 7h8a4 4 0 0 1 0 8H9",
    remove: "M4 6h12M8 6V4h4v2m-6.5 0 .7 10h7.6l.7-10M8.5 9v4m3-4v4",
    controls: "M4 6h12M4 14h12M8 4v4m4 4v4",
    replace: "M4 8h11m-3-3 3 3-3 3M16 13H5m3-3-3 3 3 3"
  };
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[kind]} />
  </svg>;
}

const ToolbarEscape = createContext<() => void>(() => {});

export function BlockToolButton({ onKeyDown, className = "", ...props }: ComponentProps<typeof Button>) {
  const escape = useContext(ToolbarEscape);
  return <Button {...props} className={`attachment-tool ${className}`} onKeyDown={(event) => {
    onKeyDown?.(event);
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      escape();
    }
  }} />;
}

export function BlockToolbar({ id, label, alignment, onEscape, children, className = "" }: {
  id: string;
  label: string;
  alignment?: { value: BlockAlignment; onChange: (value: BlockAlignment) => void };
  onEscape: () => void;
  children: ReactNode;
  className?: string;
}) {
  return <ToolbarEscape.Provider value={onEscape}>
    <ActionChip id={id} role="group" aria-label={label} className={`block-toolbar ${className}`}>
      {alignment && <AlignmentTool {...alignment} />}
      {children}
    </ActionChip>
  </ToolbarEscape.Provider>;
}

function ToolPanel({ id, trigger, children, placementKey }: {
  id: string;
  trigger: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
  placementKey?: BlockAlignment;
}) {
  const [position, setPosition] = useState({ left: 0, above: false, maxHeight: 0 });
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const button = trigger.current;
    const popup = panel.current;
    const editor = button?.closest(".ink-editor");
    if (!button || !popup || !editor) return;
    const viewport = window.visualViewport;
    const place = () => {
      const bounds = button.getBoundingClientRect();
      const area = editor.getBoundingClientRect();
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const leftEdge = Math.max(area.left, viewportLeft) + 4;
      const rightEdge = Math.min(area.right, viewportLeft + (viewport?.width ?? window.innerWidth)) - 4;
      const above = bounds.top - Math.max(area.top, viewportTop) - 8;
      const formatting = editor.closest("main")?.querySelector('[role="toolbar"][aria-label="Formatting"]:not([inert])')?.getBoundingClientRect();
      const formattingTop = formatting && formatting.top > area.top ? formatting.top : Infinity;
      const below = Math.min(area.bottom, formattingTop, viewportTop + (viewport?.height ?? window.innerHeight)) - bounds.bottom - 8;
      const showAbove = below < popup.scrollHeight && above > below;
      const left = Math.max(leftEdge, Math.min(bounds.left, rightEdge - popup.offsetWidth)) - bounds.left;
      setPosition({ left, above: showAbove, maxHeight: Math.max(0, showAbove ? above : below) });
    };
    const observer = new ResizeObserver(place);
    observer.observe(editor);
    const frame = button.closest("[data-resize-attachment]");
    if (frame) observer.observe(frame);
    editor.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    place();
    return () => {
      observer.disconnect();
      editor.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
    };
  }, [trigger, placementKey]);

  return <ActionChip id={id} ref={panel} className={`action-chip-panel attachment-tool-panel ${position.above ? "bottom-full mb-1" : "top-full mt-1"}`}
    style={{ left: position.left, maxHeight: position.maxHeight }}>
    {children}
  </ActionChip>;
}

function AlignmentTool({ value, onChange }: { value: BlockAlignment; onChange: (value: BlockAlignment) => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (open) trigger.current?.parentElement?.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!open || event.key !== "Escape") return;
    event.stopPropagation();
    event.preventDefault();
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };

  return <div className="relative" onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <BlockToolButton ref={trigger} aria-label="Alignment" title="Alignment"
      aria-expanded={open} aria-controls={open ? id : undefined} onKeyDown={onKeyDown} onClick={() => setOpen(!open)}>
      <AlignmentIcon value={value} />
    </BlockToolButton>
    {open && <ToolPanel id={id} trigger={trigger} placementKey={value}>
      <AlignmentControl value={value} onChange={onChange} onKeyDown={onKeyDown} />
    </ToolPanel>}
  </div>;
}

type Dimension = { value: number; min: number; max: number; step: number; onChange: (value: number) => void };

export function BlockResizeControl({ trigger, active, toggle, close, width, height }: {
  trigger: RefObject<HTMLButtonElement | null>;
  active: boolean;
  toggle: () => void;
  close: () => void;
  width: Dimension;
  height?: Dimension;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const panelOpen = active && open;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || !active) return;
    event.stopPropagation();
    event.preventDefault();
    setOpen(false);
    close();
  };
  const dimension = (label: string, { value, min, max, step, onChange }: Dimension, unit: string) =>
    <div role="group" aria-label={label} className="action-chip-stepper grid items-center text-center">
      <BlockToolButton onKeyDown={onKeyDown} aria-label={`Decrease ${label.toLowerCase()}`} aria-disabled={value <= min}
        onClick={() => { if (value > min) onChange(Math.max(min, value - step)); }}>−</BlockToolButton>
      <span className="whitespace-nowrap tabular-nums" aria-live="polite">{value}{unit}</span>
      <BlockToolButton onKeyDown={onKeyDown} aria-label={`Increase ${label.toLowerCase()}`} aria-disabled={value >= max}
        onClick={() => { if (value < max) onChange(Math.min(max, value + step)); }}>+</BlockToolButton>
    </div>;

  return <div className="relative" onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <BlockToolButton ref={trigger} aria-label="Resize" title="Resize" aria-expanded={panelOpen} aria-pressed={active}
      aria-controls={panelOpen ? id : undefined} onKeyDown={onKeyDown} onClick={() => {
        if (!active || panelOpen) toggle();
        setOpen(!panelOpen);
      }}>
      <BlockToolIcon kind="resize" />
    </BlockToolButton>
    {panelOpen && <ToolPanel id={id} trigger={trigger}>
      {dimension("Width", width, "%")}
      {height && dimension("Height", height, " px")}
    </ToolPanel>}
  </div>;
}
