import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { BlockAlignment } from "@ink/schemas";
import { useWide } from "../lib/layout";
import { ChevronSideIcon } from "../writing/icons";
import { AlignmentControl, AlignmentIcon } from "./AlignmentControl";
import { ActionChip, ActionChipButton, type ControlDensity } from "./ActionPill";
import { ConfirmRemoveContent } from "./ConfirmRemoveContent";
import { ConfirmRemoveDialog } from "./ConfirmRemoveDialog";
import { getRemoveConfirmation, type RemoveTargetKind } from "./removeConfirmation";
import type { useResizeMode } from "./ResizeMode";

export function BlockToolIcon({ kind }: { kind: "resize" | "reset" | "remove" | "options" | "replace" }) {
  const paths = {
    resize: "M8 4H4v4m8 8h4v-4M4 4l4.5 4.5m7.5 7.5-4.5-4.5",
    reset: "M7 4 4 7l3 3M4 7h8a4 4 0 0 1 0 8H9",
    remove: "M4 6h12M8 6V4h4v2m-6.5 0 .7 10h7.6l.7-10M8.5 9v4m3-4v4",
    options: "M4 10h.01m6 0h.01m6 0h.01",
    replace: "M4 8h11m-3-3 3 3-3 3M16 13H5m3-3-3 3 3 3"
  };
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[kind]} />
  </svg>;
}

function ToolPanel({ id, label, trigger, children, placementKey, panel, preferredWidth = 172, density = "compact" }: {
  id: string;
  label: string;
  panel: RefObject<HTMLDivElement | null>;
  trigger: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
  placementKey?: BlockAlignment;
  preferredWidth?: number;
  density?: ControlDensity;
}) {
  const [position, setPosition] = useState({ left: 0, above: false, maxHeight: 0, width: preferredWidth });
  useLayoutEffect(() => {
    const button = trigger.current;
    const popup = panel.current;
    const editor = button?.closest(".ink-editor");
    if (!button || !popup || !editor) return;
    const viewport = window.visualViewport;
    const frame = button.closest("[data-resize-attachment]");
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
      const available = Math.max(0, rightEdge - leftEdge);
      const frameWidth = frame?.getBoundingClientRect().width ?? preferredWidth;
      const width = Math.min(preferredWidth, available, Math.max(preferredWidth > 172 ? preferredWidth : 156, frameWidth - 8));
      const left = Math.max(leftEdge, Math.min(bounds.right, rightEdge) - width) - bounds.left;
      setPosition({ left, above: showAbove, maxHeight: Math.max(0, showAbove ? above : below), width });
    };
    const observer = new ResizeObserver(place);
    observer.observe(editor);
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
  }, [trigger, placementKey, panel, label, preferredWidth]);

  return <ActionChip id={id} ref={panel} density={density} role="group" aria-label={label} className={`action-chip-panel attachment-tool-panel ${position.above ? "bottom-full mb-1" : "top-full mt-1"}`}
    style={{ left: position.left, maxHeight: position.maxHeight, width: position.width }}
    onMouseDown={(event) => event.preventDefault()}>
    {children}
  </ActionChip>;
}

type Preset = { label: string; value: number };
type Size = { value: number; onChange: (value: number) => void };

function Presets({ name, value, choices, onChange, onKeyDown }: Size & {
  name: string;
  choices: Preset[];
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const group = useId();
  return <fieldset className="action-chip-presets">
    <legend>{name}</legend>
    <div className="ink-segmented-track">
      {choices.map((choice) => <label key={choice.value} className="action-chip-choice ink-segmented-option">
        <input type="radio" name={group} checked={choice.value === value} onChange={() => onChange(choice.value)} onKeyDown={onKeyDown} />
        <span>{choice.label}</span>
      </label>)}
    </div>
  </fieldset>;
}

export function BlockMenu({ name, removeKind, density = "compact", mode, width, height, alignment, onReset, onReplace, onRemove, look = "chip", className = "" }: {
  name: string;
  removeKind?: RemoveTargetKind;
  density?: ControlDensity;
  mode: ReturnType<typeof useResizeMode>;
  width?: Size & { min?: number };
  height?: Size & { normal: number };
  alignment?: { value: BlockAlignment; onChange: (value: BlockAlignment) => void };
  onReset?: () => void;
  onReplace?: () => void;
  onRemove: () => void;
  look?: "chip" | "inline";
  className?: string;
}) {
  const wide = useWide();
  const [page, setPage] = useState<"actions" | "size" | "align" | "confirm">("actions");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const open = mode.active && !mode.resizing;
  const resolvedKind: RemoveTargetKind = removeKind ?? (name === "Picture" ? "image" : name === "Rough sheet" ? "rough" : "pdf");
  const removeCopy = getRemoveConfirmation(resolvedKind, name);
  const heading = page === "size" ? "Size" : page === "align" ? "Align" : removeCopy.title;
  const minimumWidth = width?.min ?? 60;
  const widthChoices = [...new Set([Math.max(60, minimumWidth), Math.max(80, minimumWidth), 100])]
    .map((value) => ({ value, label: value === 100 ? "Full" : `${value}%` }));

  useLayoutEffect(() => {
    if (open) {
      const target = page === "confirm"
        ? panel.current?.querySelector<HTMLButtonElement>("[data-cancel-remove]")
        : panel.current?.querySelector("button");
      target?.focus({ preventScroll: true });
    } else {
      setPage("actions");
    }
  }, [open, page]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || !mode.active) return;
    event.preventDefault();
    event.stopPropagation();
    if (open && page !== "actions") setPage("actions");
    else mode.escape();
  };
  const finish = (action: () => void) => {
    mode.escape();
    action();
  };
  const action = (label: string, icon: ReactNode, onClick: () => void, tone?: "danger") =>
    <ActionChipButton tone={tone} onKeyDown={onKeyDown} onClick={onClick}>{icon}{label}</ActionChipButton>;

  return <div className={`block-menu ${className}`} data-density={density} data-look={look} data-resizing={mode.resizing || undefined}>
    <ActionChipButton className="block-menu-trigger" ref={mode.trigger} iconOnly={!mode.resizing}
        aria-label={mode.resizing ? "Done resizing" : `${name} options`} title={mode.resizing ? "Done resizing" : `${name} options`}
        aria-expanded={mode.resizing ? undefined : open} aria-controls={open ? mode.toolbarId : undefined}
        onMouseDown={(event) => event.preventDefault()}
        onKeyDown={onKeyDown} onClick={() => {
          if (mode.active) mode.close();
          else { setPage("actions"); mode.activate(); }
        }}>
      {mode.resizing ? "Done" : <BlockToolIcon kind="options" />}
    </ActionChipButton>
    {open && <ToolPanel id={mode.toolbarId} label={page === "actions" ? `${name} actions` : heading} trigger={mode.trigger}
      panel={panel} placementKey={alignment?.value} preferredWidth={page === "confirm" ? 248 : 172} density={density}>
      {page === "actions" ? <div className="block-menu-actions">
        {width && action("Size", <BlockToolIcon kind="resize" />, () => setPage("size"))}
        {alignment && action("Align", <AlignmentIcon value={alignment.value} />, () => setPage("align"))}
        {onReset && action("Reset size", <BlockToolIcon kind="reset" />, () => finish(onReset))}
        {onReplace && action("Replace picture", <BlockToolIcon kind="replace" />, () => finish(onReplace))}
        {action("Remove", <BlockToolIcon kind="remove" />, () => {
          if (wide) setPage("confirm");
          else { mode.escape(); setConfirmRemove(true); }
        }, "danger")}
      </div> : <>
        <ActionChipButton className="block-menu-back" aria-label={`${heading}, back to actions`} onKeyDown={onKeyDown} onClick={() => setPage("actions")}>
          <ChevronSideIcon dir="left" size={14} />{heading}
        </ActionChipButton>
        {page === "size" && width && <>
          <div className="block-menu-body">
            <Presets name="Width" {...width} choices={widthChoices} onKeyDown={onKeyDown} />
            {height && <Presets name="Height" {...height} choices={[{ label: "Short", value: 160 }, { label: "Normal", value: height.normal }, { label: "Tall", value: 320 }]} onKeyDown={onKeyDown} />}
          </div>
          <div className="block-menu-footer">{action("Resize manually", null, mode.startResize)}</div>
        </>}
        {page === "align" && alignment && <div className="block-menu-body">
          <AlignmentControl {...alignment} onKeyDown={onKeyDown} />
        </div>}
        {page === "confirm" && <ConfirmRemoveContent
          copy={removeCopy}
          variant="popover"
          showHeader={false}
          onKeyDown={onKeyDown}
          onCancel={() => setPage("actions")}
          onConfirm={() => finish(onRemove)}
        />}
      </>}
    </ToolPanel>}
    {confirmRemove && (
      <ConfirmRemoveDialog
        copy={removeCopy}
        onCancel={() => {
          setConfirmRemove(false);
          mode.trigger.current?.focus({ preventScroll: true });
        }}
        onConfirm={() => {
          setConfirmRemove(false);
          onRemove();
        }}
      />
    )}
  </div>;
}
