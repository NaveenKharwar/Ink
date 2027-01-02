import type { Editor } from "@tiptap/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { moveVisibleEntry, studyEntries, type StudyEntry } from "../editor/studyWidgets";

type Props = { editor: Editor; enabled: boolean; children: ReactNode };
type Placement = { owner: Element; anchor: Element; index: number; top: number; left: number; name: string };
type Drag = { pointer: number; owner: Element; startY: number; pointerY: number; boundary: number | null; moved: boolean };

const SCROLL_EDGE = 72;
const SCROLL_SPEED = 18;
const VISIBLE_MARGIN = 8;

function writingBounds(scroller: HTMLElement) {
  const rect = scroller.getBoundingClientRect();
  const viewport = window.visualViewport;
  const top = Math.max(rect.top, viewport?.offsetTop ?? 0) + VISIBLE_MARGIN;
  let bottom = Math.min(rect.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - VISIBLE_MARGIN;
  const toolbar = scroller.closest("main")?.querySelector<HTMLElement>('[role="toolbar"][aria-label="Formatting"]:not([inert])');
  if (toolbar) {
    const bar = toolbar.getBoundingClientRect();
    if (bar.width && bar.height && bar.right > rect.left && bar.left < rect.right && bar.top > top && bar.top < bottom) {
      bottom = bar.top - VISIBLE_MARGIN;
    }
  }
  return { top, bottom: Math.max(top, bottom) };
}

function anchorFor(owner: Element): Element {
  // Tiptap can wrap the node view in a renderer element. Only inspect the entry itself.
  const view = owner.querySelector(":scope > [data-node-view-wrapper]") ?? owner;
  if (view.matches("[data-block-move-anchor]")) return view;
  return view.querySelector(":scope > [data-block-move-anchor]")
    ?? (view.hasAttribute("data-block-move-surface") ? view.querySelector("[data-block-move-anchor]") : null)
    ?? owner;
}

export function BlockHandle({ editor, enabled, children }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const hovered = useRef(false);
  const suppressClick = useRef(false);
  const handle = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const motionFrame = useRef<number | null>(null);
  const trackingFrame = useRef<number | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const movedObserver = useRef<ResizeObserver | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [menu, setMenu] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [dropY, setDropY] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => () => {
    if (motionFrame.current !== null) cancelAnimationFrame(motionFrame.current);
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    if (trackingFrame.current !== null) cancelAnimationFrame(trackingFrame.current);
    movedObserver.current?.disconnect();
  }, []);
  const elementFor = useCallback((entry: StudyEntry): Element | null => {
    if (entry.kind === "block") {
      const node = editor.view.nodeDOM(entry.pos);
      return node instanceof Element ? node : null;
    }
    return [...editor.view.dom.querySelectorAll<HTMLElement>("[data-study-widget]")].find((element) => element.dataset.studyWidget === entry.id) ?? null;
  }, [editor]);
  const measurePlacement = useCallback((index: number, owner: Element, previous: Placement | null) => {
    const root = host.current;
    if (!root) return null;
    const anchor = anchorFor(owner);
    const rect = anchor.getBoundingClientRect();
    const bounds = root.getBoundingClientRect();
    const top = rect.top - bounds.top;
    const left = rect.left - bounds.left;
    const name = anchor.getAttribute("data-study-name") ?? "block";
    return previous?.owner === owner && previous.anchor === anchor && previous.index === index && previous.top === top && previous.left === left && previous.name === name
      ? previous : { owner, anchor, index, top, left, name };
  }, []);
  const place = useCallback((index: number) => {
    const entry = studyEntries(editor)[index];
    const owner = entry && elementFor(entry);
    if (owner) setPlacement((previous) => measurePlacement(index, owner, previous));
  }, [editor, elementFor, measurePlacement]);
  const refresh = useCallback(() => {
    if (drag.current) return;
    setPlacement((previous) => {
      if (!previous) return null;
      const index = studyEntries(editor).findIndex((entry) => elementFor(entry) === previous.owner);
      return index < 0 ? null : measurePlacement(index, previous.owner, previous);
    });
  }, [editor, elementFor, measurePlacement]);
  const owner = placement?.owner;
  const anchor = placement?.anchor;
  useEffect(() => {
    if (!enabled || !owner || !anchor) return;
    const sizes = new ResizeObserver(refresh);
    sizes.observe(owner);
    if (anchor !== owner) sizes.observe(anchor);
    if (host.current) sizes.observe(host.current);
    // Alignment can change only a margin, so size and editor transactions alone miss it.
    const layout = new MutationObserver(refresh);
    for (let element: Element | null = anchor; element && owner.contains(element); element = element.parentElement) {
      layout.observe(element, { attributeFilter: ["style", "class"], childList: true });
    }
    return () => { sizes.disconnect(); layout.disconnect(); };
  }, [anchor, enabled, owner, refresh]);
  const selectedIndex = useCallback(() => {
    const blockIndex = editor.state.selection.$from.index(0);
    let seen = 0;
    return studyEntries(editor).findIndex((entry) => entry.kind === "block" && seen++ === blockIndex);
  }, [editor]);
  useEffect(() => {
    const root = host.current;
    if (!root || !enabled) return;
    const pick = (event: Event) => {
      const target = event.target;
      if (drag.current || menu || !(target instanceof Element) || !editor.view.dom.contains(target)) return;
      const pointing = event.type === "pointerover" || event.type === "pointermove";
      if (pointing && event instanceof globalThis.PointerEvent && event.pointerType !== "mouse") return;
      if (pointing) hovered.current = true;
      if (owner?.contains(target)) return;
      const index = studyEntries(editor).findIndex((entry) => elementFor(entry)?.contains(target));
      if (index >= 0) place(index);
    };
    root.addEventListener("pointermove", pick);
    root.addEventListener("pointerdown", pick);
    root.addEventListener("focusin", pick);
    return () => { root.removeEventListener("pointermove", pick); root.removeEventListener("pointerdown", pick); root.removeEventListener("focusin", pick); };
  }, [editor, elementFor, enabled, menu, owner, place]);
  useEffect(() => {
    if (!enabled) { setPlacement(null); setMenu(false); return; }
    const selection = () => { if (editor.isFocused && !drag.current && !menu) place(selectedIndex()); };
    let frame: number | null = null;
    const changed = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = null;
        refresh();
      });
    };
    editor.on("selectionUpdate", selection);
    editor.on("focus", selection);
    editor.on("transaction", changed);
    selection();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      editor.off("selectionUpdate", selection);
      editor.off("focus", selection);
      editor.off("transaction", changed);
    };
  }, [editor, enabled, place, refresh, selectedIndex, menu]);
  useEffect(() => {
    if (!menu) return;
    const focusFrame = requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    });
    const closeOnPointer = (event: globalThis.PointerEvent) => { if (event.target instanceof Node && !host.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setMenu(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") { setMenu(false); handle.current?.focus(); } };
    document.addEventListener("pointerdown", closeOnPointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => { cancelAnimationFrame(focusFrame); document.removeEventListener("pointerdown", closeOnPointer); document.removeEventListener("keydown", closeOnEscape); };
  }, [menu]);
  useLayoutEffect(() => {
    if (!menu) { setMenuPosition(null); return; }
    const update = () => {
      const button = handle.current;
      const popup = menuRef.current;
      if (!button || !popup) return;
      const buttonRect = button.getBoundingClientRect();
      const scroller = host.current?.closest<HTMLElement>(".ink-editor");
      const bounds = scroller && writingBounds(scroller);
      const topEdge = bounds?.top ?? 8;
      const bottomEdge = bounds?.bottom ?? window.innerHeight - 8;
      const height = popup.offsetHeight;
      const below = buttonRect.bottom;
      const top = below + height <= bottomEdge ? below : Math.max(topEdge, buttonRect.top - height);
      const left = Math.max(8, Math.min(buttonRect.left, window.innerWidth - popup.offsetWidth - 8));
      setMenuPosition({ top, left });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => { window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true); };
  }, [menu, placement?.top, placement?.left]);
  const moveTo = (index: number, boundary: number) => {
    const next = boundary > index ? boundary - 1 : boundary;
    const entries = studyEntries(editor);
    if (motionFrame.current !== null) cancelAnimationFrame(motionFrame.current);
    movedObserver.current?.disconnect();
    movedObserver.current = null;
    entries.forEach((entry) => elementFor(entry)?.getAnimations().filter((animation) => animation.id === "block-move").forEach((animation) => animation.cancel()));
    const before = entries.map((entry) => elementFor(entry)?.getBoundingClientRect().top ?? null);
    const priorName = placement?.name ?? "block";
    const focusAtMove = document.activeElement;
    const moved = moveVisibleEntry(editor, index, boundary);
    setMenu(false);
    if (moved) {
      setAnnouncement(`Moved ${priorName} ${next < index ? "up" : "down"}, position ${next + 1} of ${entries.length}.`);
      motionFrame.current = requestAnimationFrame(() => {
        motionFrame.current = null;
        const oldPositions = [...before];
        const [movedPosition] = oldPositions.splice(index, 1);
        oldPositions.splice(next, 0, movedPosition ?? null);
        const movedEntry = studyEntries(editor)[next];
        const movedOwner = movedEntry && elementFor(movedEntry);
        const movedElement = movedOwner && anchorFor(movedOwner);
        const scroller = host.current?.closest<HTMLElement>(".ink-editor");
        const reveal = () => {
          if (!movedElement || !scroller || !movedElement.isConnected) return false;
          const item = movedElement.getBoundingClientRect();
          const { top, bottom } = writingBounds(scroller);
          const distance = item.height > bottom - top || item.top < top ? item.top - top
            : item.bottom > bottom ? item.bottom - bottom : 0;
          const target = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, scroller.scrollTop + distance));
          const scrolling = Math.abs(target - scroller.scrollTop) > 1;
          if (scrolling) scroller.scrollTo({ top: target, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
          return scrolling;
        };
        const active = document.activeElement;
        const restoreFocus = !editor.isFocused && (active === focusAtMove || active === document.body || active === handle.current);
        const scrolling = restoreFocus && reveal();
        if (restoreFocus) {
          place(next);
          handle.current?.focus({ preventScroll: true });
        }
        if (movedElement && restoreFocus) {
          movedObserver.current = new ResizeObserver(() => {
            if (document.activeElement !== handle.current || !movedElement.isConnected) {
              movedObserver.current?.disconnect();
              movedObserver.current = null;
              return;
            }
            reveal();
            place(next);
          });
          movedObserver.current.observe(movedElement);
          if (host.current) movedObserver.current.observe(host.current);
        }
        if (!scrolling && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          studyEntries(editor).forEach((entry, i) => {
            const element = elementFor(entry);
            const previous = oldPositions[i];
            if (!element || previous == null) return;
            const offset = previous - element.getBoundingClientRect().top;
            if (Math.abs(offset) < 1) return;
            element.getAnimations().filter((animation) => animation.id === "block-move").forEach((animation) => animation.cancel());
            const animation = element.animate([{ transform: `translateY(${offset}px)` }, { transform: "translateY(0)" }], { duration: 240, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
            animation.id = "block-move";
            if (i === next) {
              if (trackingFrame.current !== null) cancelAnimationFrame(trackingFrame.current);
              const trackAnimation = () => {
                refresh();
                trackingFrame.current = animation.playState === "running" ? requestAnimationFrame(trackAnimation) : null;
              };
              trackingFrame.current = requestAnimationFrame(trackAnimation);
            }
          });
        }
      });
    }
  };
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    const owner = placement?.owner;
    if (!enabled || !event.isPrimary || event.button !== 0 || !owner) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, owner, startY: event.clientY, pointerY: event.clientY, boundary: null, moved: false };
  };
  const updateBoundary = () => {
    const state = drag.current; const root = host.current;
    if (!state || !root) return;
    // Drop boundaries belong to the document entries, including compact picture controls.
    const top = root.getBoundingClientRect().top;
    const y = state.pointerY - top;
    const positions = studyEntries(editor).map((entry) => {
      const rect = elementFor(entry)?.getBoundingClientRect();
      return rect && { top: rect.top - top, bottom: rect.bottom - top };
    });
    state.boundary = null;
    if (!positions.length || positions.some((box) => !box)) { setDropY(null); return; }
    const found = positions.findIndex((box) => box && y < (box.top + box.bottom) / 2);
    const boundary = found < 0 ? positions.length : found;
    state.boundary = boundary;
    const box = boundary === positions.length ? positions[positions.length - 1] : positions[boundary];
    if (box) setDropY(boundary === positions.length ? box.bottom + 3 : box.top - 3);
  };
  const scrollWhileDragging = () => {
    scrollFrame.current = null;
    const state = drag.current;
    const scroller = host.current?.closest<HTMLElement>(".ink-editor");
    if (!state?.moved || !scroller) return;
    const { top, bottom } = writingBounds(scroller);
    const edge = Math.min(SCROLL_EDGE, (bottom - top) / 2);
    if (edge <= 0) return;
    const distance = state.pointerY < top + edge ? state.pointerY - (top + edge)
      : state.pointerY > bottom - edge ? state.pointerY - (bottom - edge) : 0;
    if (!distance) return;
    const speed = Math.sign(distance) * SCROLL_SPEED * Math.min(1, Math.abs(distance) / edge);
    const before = scroller.scrollTop;
    scroller.scrollTop += speed;
    if (scroller.scrollTop === before) return;
    updateBoundary();
    scrollFrame.current = requestAnimationFrame(scrollWhileDragging);
  };
  const track = (event: PointerEvent<HTMLButtonElement>) => {
    const state = drag.current;
    if (!state || state.pointer !== event.pointerId) return;
    state.pointerY = event.clientY;
    if (!state.moved && Math.abs(event.clientY - state.startY) < 6) return;
    state.moved = true;
    event.preventDefault();
    updateBoundary();
    if (scrollFrame.current === null) scrollFrame.current = requestAnimationFrame(scrollWhileDragging);
  };
  const finish = (event: PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const state = drag.current;
    if (!state || state.pointer !== event.pointerId) return false;
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
    if (state.moved && !cancelled) updateBoundary();
    drag.current = null; setDropY(null);
    if (state.moved && !cancelled && state.boundary !== null) {
      const index = studyEntries(editor).findIndex((entry) => elementFor(entry) === state.owner);
      if (index >= 0) moveTo(index, state.boundary);
    }
    return state.moved;
  };
  return <div ref={host} className={`relative ${enabled ? "wide:pl-11 [--block-handle-width:2rem] wide:[--block-handle-width:2.75rem]" : ""}`}
    onMouseLeave={() => { hovered.current = false; if (!editor.isFocused && !menu && !host.current?.contains(document.activeElement)) setPlacement(null); }}
    onBlurCapture={() => { requestAnimationFrame(() => { if (!hovered.current && !menu && !editor.isFocused && !host.current?.contains(document.activeElement) && !menuRef.current?.contains(document.activeElement)) setPlacement(null); }); }}>
    {children}
    <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
    {enabled && placement && <div className="absolute z-20" style={{ top: placement.top - 8, left: `calc(${placement.left}px - var(--block-handle-width, 2rem))` }}>
      <button ref={handle} type="button" aria-label={`Move ${placement.name}`} aria-expanded={menu} title="Drag to move, or click for options" onPointerDown={(event) => { suppressClick.current = false; start(event); }} onPointerMove={track} onPointerUp={(event) => { suppressClick.current = finish(event); }} onPointerCancel={(event) => finish(event, true)} onLostPointerCapture={(event) => finish(event, true)}
        onClick={(event) => { if (event.detail && suppressClick.current) { suppressClick.current = false; return; } setMenu((open) => !open); }}
        className="flex h-11 w-8 touch-none cursor-grab items-center justify-center rounded-md border-0 bg-transparent text-ink-muted hover:bg-row-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent active:cursor-grabbing wide:w-11">
        <svg aria-hidden="true" width="12" height="18" viewBox="0 0 12 18" fill="currentColor"><circle cx="3" cy="3" r="1.3"/><circle cx="9" cy="3" r="1.3"/><circle cx="3" cy="9" r="1.3"/><circle cx="9" cy="9" r="1.3"/><circle cx="3" cy="15" r="1.3"/><circle cx="9" cy="15" r="1.3"/></svg>
      </button>
      {menu && createPortal(<div ref={menuRef} role="group" aria-label={`Move ${placement.name}`} style={{ top: menuPosition?.top ?? 0, left: menuPosition?.left ?? 0, visibility: menuPosition ? "visible" : "hidden" }} className="fixed z-50 w-40 rounded-md border border-line bg-surface p-1 font-sans text-[13px] shadow-[var(--shadow-menu)]">
        <button type="button" disabled={placement.index === 0} onClick={() => moveTo(placement.index, placement.index - 1)} className="min-h-11 w-full rounded-md px-3 text-left text-ink hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-35">↑ &nbsp; Move up</button>
        <button type="button" disabled={placement.index === studyEntries(editor).length - 1} onClick={() => moveTo(placement.index, placement.index + 2)} className="min-h-11 w-full rounded-md px-3 text-left text-ink hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-35">↓ &nbsp; Move down</button>
      </div>, document.body)}
    </div>}
    {dropY !== null && <div aria-hidden="true" className="pointer-events-none absolute right-0 left-0 z-10 h-0.5 rounded bg-accent wide:left-11" style={{ top: dropY }} />}
  </div>;
}
