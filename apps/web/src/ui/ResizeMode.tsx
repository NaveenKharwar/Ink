import { createContext, useContext, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";
import { Button } from "./Button";
import { MenuRow } from "./MenuRow";

const ResizeModeContext = createContext<{
  active: string | null;
  setActive: (id: string | null) => void;
} | null>(null);

const AttachmentColumnContext = createContext({ width: 0, maxPercent: 100 });

export function useAttachmentColumn() {
  return useContext(AttachmentColumnContext);
}

export function ResizeModeProvider({ editor, children }: { editor: Editor; children: ReactNode }) {
  const [active, setActive] = useState<string | null>(null);
  const [layout, setLayout] = useState({ width: 0, maxPercent: 100 });

  useEffect(() => {
    const column = editor.view.dom;
    const paper = column.closest<HTMLElement>(".ink-editor");
    const writingContent = column.closest<HTMLElement>("[data-writing-content]");
    if (!paper || !writingContent) return;
    const measure = () => {
      const content = column.getBoundingClientRect();
      if (!content.width) return;
      const visibleLeft = paper.getBoundingClientRect().left + paper.clientLeft;
      const visibleRight = visibleLeft + paper.clientWidth;
      const edgeSpace = Math.max(44, parseFloat(getComputedStyle(writingContent).paddingRight) + 22);
      const sideSpace = Math.min(content.left - visibleLeft, visibleRight - content.right);
      const extraWidth = Math.max(0, sideSpace - edgeSpace) * 2;
      const maxPercent = Math.min(200, 100 + Math.floor(extraWidth / content.width * 100));
      setLayout((previous) => previous.width === content.width && previous.maxPercent === maxPercent
        ? previous : { width: content.width, maxPercent });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(paper);
    observer.observe(column);
    observer.observe(writingContent);
    window.addEventListener("resize", measure);
    measure();
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [editor]);

  return <AttachmentColumnContext.Provider value={layout}>
    <ResizeModeContext.Provider value={{ active, setActive }}>{children}</ResizeModeContext.Provider>
  </AttachmentColumnContext.Provider>;
}

export function useResizeMode() {
  const id = useId();
  const mode = useContext(ResizeModeContext);
  const { active: activeId, setActive } = mode ?? {};
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const active = activeId === id;

  useEffect(() => {
    if (!active && !open) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!menuRef.current?.contains(event.target)) setOpen(false);
      if (active && !menuRef.current?.closest("[data-resize-attachment]")?.contains(event.target)) setActive?.(null);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [active, open, setActive]);

  const close = () => {
    setOpen(false);
    if (active) setActive?.(null);
  };

  return {
    active,
    open,
    buttonRef,
    menuRef,
    close,
    closeMenu: () => setOpen(false),
    toggleMenu: (reveal: boolean) => { if (reveal) setActive?.(id); setOpen(!open); },
    escape: () => {
      close();
      buttonRef.current?.focus({ preventScroll: true });
    }
  };
}

type AttachmentAction = { label: string; ariaLabel?: string; tone?: "danger"; onClick: () => void };

export function AttachmentOptions({ name, mode, onReset, actions, className = "", onPicture = false }: {
  name: string;
  mode: ReturnType<typeof useResizeMode>;
  onReset?: () => void;
  actions: AttachmentAction[];
  className?: string;
  onPicture?: boolean;
}) {
  const menuId = useId();
  const [position, setPosition] = useState({ above: false, right: 0 });

  const select = (action: () => void) => {
    mode.closeMenu();
    mode.buttonRef.current?.focus({ preventScroll: true });
    action();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "Escape" || (!mode.active && !mode.open)) return;
    event.preventDefault();
    event.stopPropagation();
    mode.escape();
  };

  return <div ref={mode.menuRef} className={`relative z-20 shrink-0 ${className}`}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) mode.closeMenu(); }}>
    <Button ref={mode.buttonRef} aria-label={`${name} options`} aria-expanded={mode.open} aria-controls={mode.open ? menuId : undefined}
      data-attachment-options className="grid size-11 place-items-center border-0! bg-transparent! p-0! text-ink"
      onKeyDown={onKeyDown}
      onClick={(event) => {
        event.stopPropagation();
        const viewport = window.visualViewport;
        const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
        const bounds = event.currentTarget.getBoundingClientRect();
        const menuHeight = 12 + (actions.length + Number(Boolean(onReset))) * 44;
        const left = viewport?.offsetLeft ?? 0;
        setPosition({
          above: bottom - bounds.bottom < menuHeight && bounds.top > menuHeight,
          right: Math.max(0, Math.min(48, bounds.right - left - 168))
        });
        const touch = event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === "touch";
        mode.toggleMenu(touch || window.matchMedia("(hover: none)").matches);
      }}>
      <span aria-hidden="true" className={`flex items-center justify-center gap-[3px] rounded-md px-1.5 py-2 ${onPicture ? "bg-surface" : ""}`}>
        <span className="size-0.5 rounded-full bg-current" />
        <span className="size-0.5 rounded-full bg-current" />
        <span className="size-0.5 rounded-full bg-current" />
      </span>
    </Button>
    {mode.open && <div id={menuId} style={{ right: position.right }} className={`absolute z-30 w-40 rounded-lg border border-line-strong bg-surface p-1 font-sans shadow-[var(--shadow-menu)] ${position.above ? "bottom-full" : "top-full"}`}>
      {onReset && <MenuRow className="whitespace-nowrap" onKeyDown={onKeyDown} onClick={() => select(onReset)}>Reset size</MenuRow>}
      {actions.map(({ label, ariaLabel, tone, onClick }) =>
        <MenuRow key={label} aria-label={ariaLabel} tone={tone} className="whitespace-nowrap" onKeyDown={onKeyDown} onClick={() => select(onClick)}>{label}</MenuRow>
      )}
    </div>}
  </div>;
}
