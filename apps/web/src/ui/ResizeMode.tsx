import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Editor } from "@tiptap/core";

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
  const [resizeOwner, setResizeOwner] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const resizeButton = useRef<HTMLButtonElement>(null);
  const active = activeId === id;

  const close = () => {
    if (active) setActive?.(null);
    setResizeOwner(false);
  };

  useEffect(() => {
    if (!active) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !trigger.current?.closest("[data-resize-attachment]")?.contains(event.target)) {
        setActive?.(null);
        setResizeOwner(false);
      }
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
    };
  }, [active, setActive]);

  return {
    toolbarId: id,
    active,
    resizing: active && resizeOwner,
    trigger,
    resizeButton,
    activate: () => setActive?.(id),
    close,
    escape: () => { close(); trigger.current?.focus({ preventScroll: true }); },
    toggleResize: () => setResizeOwner(!resizeOwner),
    exitResize: () => { setResizeOwner(false); resizeButton.current?.focus({ preventScroll: true }); }
  };
}
