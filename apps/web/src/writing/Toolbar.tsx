import type { PieceLanguage, PieceStyle } from "@ink/schemas";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Dropdown } from "./Dropdown";
import {
  BulletListIcon,
  CheckCircleIcon,
  ChevronIcon,
  EraserIcon,
  IndentIcon,
  HighlighterIcon,
  KeyboardDownIcon,
  LinkIcon,
  NoteIcon,
  NumberedListIcon,
  PictureIcon,
  QuoteIcon,
  SceneBreakIcon
} from "./icons";
import { LinkField } from "./LinkField";
import { HighlightColors, markupSwatchButton } from "./MarkupControls";
import { placeSelectionChip } from "./markupTools";
import { Button } from "../ui/Button";
import { Loader } from "../ui/Loader";
import type { PictureAdder } from "./usePictureAdder";
import type { SaveState } from "./usePieceSave";

export const LANGUAGES: Array<{ value: PieceLanguage; label: string }> = [
  { value: "en", label: "English" },
  { value: "hi", label: "हिन्दी" },
  { value: "hi-Latn", label: "Hinglish" }
];

type BlockType = "paragraph" | "h1" | "h2" | "h3";
const BLOCK_OPTIONS: Array<{ value: BlockType; label: string }> = [
  { value: "paragraph", label: "Paragraph" },
  { value: "h1", label: "Heading 1" },
  { value: "h2", label: "Heading 2" },
  { value: "h3", label: "Heading 3" }
];

type Props = {
  editor: Editor;
  style: PieceStyle;
  wide: boolean;
  words: number;
  language: PieceLanguage;
  onLanguage: (language: PieceLanguage) => void;
  save: SaveState;
  /** Phone: how much of the screen the keyboard covers (0 when it's closed). */
  keyboardInset?: number;
  /** Adds pictures to a Notes piece. */
  pictures: PictureAdder;
  focusMode?: boolean;
};

// The same slide as Ink's side sheets (360ms, same curve); with reduced motion it moves at once.
// Room kept between the tools and the words/save group when they share one line.
const GROUP_GAP = 24;

const SLIDE = "transition-[translate,opacity] duration-[360ms] ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none";

function Tool({
  label,
  active,
  tabIndex,
  onFocus,
  onClick,
  wide,
  children
}: {
  label: string;
  active?: boolean;
  tabIndex?: number;
  onFocus?: () => void;
  onClick: () => void;
  wide: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      tabIndex={tabIndex}
      onFocus={onFocus}
      // Keep the writer's selection in the page.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`touch-44 flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 p-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none ${
        wide ? "w-9 focus-visible:outline-offset-2" : "w-[34px] rounded-md focus-visible:outline-offset-[-2px]"
      } ${
        active
          ? "bg-surface-hover text-ink ring-1 ring-inset ring-ink/25 hover:bg-line/75"
          : "bg-transparent text-ink/75 hover:bg-row-hover hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

const SAVE_SHORT = { idle: "", saving: "Saving", saved: "Saved", device: "On this device", refused: "Not synced", unsafe: "Not saved" } as const;

function RemoveHighlight({ editor, from, to }: { editor: Editor; from: number; to: number }) {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const update = () => {
      const start = editor.view.coordsAtPos(from);
      const end = editor.view.coordsAtPos(to);
      const width = button.current?.offsetWidth ?? 44;
      const height = button.current?.offsetHeight ?? 44;
      const viewport = window.visualViewport;
      const minX = (viewport?.offsetLeft ?? 0) + 8;
      const minY = (viewport?.offsetTop ?? 0) + 8;
      const maxX = (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth) - 8;
      const maxY = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight) - 8;
      const paper = editor.view.dom.closest("main")?.getBoundingClientRect();
      const top = Math.min(start.top, end.top);
      const bottom = Math.max(start.bottom, end.bottom);
      const visibleTop = Math.max(minY, paper?.top ?? minY);
      const visibleBottom = Math.min(maxY, paper?.bottom ?? maxY);
      if (bottom < visibleTop || top > visibleBottom) { setPosition(null); return; }
      setPosition(placeSelectionChip({ x: end.right, top, bottom, minX, maxX, minY: visibleTop, maxY: visibleBottom }, { width, height }, window.matchMedia("(pointer: coarse)").matches));
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    return () => { window.removeEventListener("scroll", update, true); window.removeEventListener("resize", update); window.visualViewport?.removeEventListener("resize", update); window.visualViewport?.removeEventListener("scroll", update); };
  }, [editor, from, to]);
  return createPortal(
    <Button ref={button} aria-label="Remove highlight" title="Remove highlight" onPointerDown={(event) => event.preventDefault()}
      onClick={() => editor.chain().focus().unsetMark("highlight").run()}
      className="fixed! z-50 flex size-11 items-center justify-center rounded-full! border-0! bg-transparent! p-0! text-ink-muted hover:bg-transparent! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      style={position ? { ...position } : { visibility: "hidden" }}>
      <span className="flex size-8 items-center justify-center rounded-full border border-line bg-surface shadow-[var(--shadow-menu)] hover:bg-row-hover">
        <EraserIcon />
      </span>
    </Button>, document.body
  );
}

// The tool bar: the style's formatting tools, then word count, language (desktop) and save state.
export function Toolbar({ editor, style, wide, words, language, onLanguage, save, keyboardInset = 0, pictures, focusMode = false }: Props) {
  // The writer can slide the bar down with the tab on its top edge; it stays down until they
  // tap the tab left at the bottom. Nothing hides it on its own.
  // Focus mode reuses the same tuck mechanism and restores the prior tuck state on exit.
  const [tucked, setTucked] = useState(false);
  const wasTucked = useRef(false);
  const prevFocus = useRef(focusMode);
  useEffect(() => {
    if (focusMode === prevFocus.current) return;
    prevFocus.current = focusMode;
    if (focusMode) {
      wasTucked.current = tucked;
      setTucked(true);
    } else {
      setTucked(wasTucked.current);
    }
  }, [focusMode, tucked]);
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      highlight: e.isActive("highlight"),
      selectionFrom: e.state.selection.from,
      selectionTo: e.state.selection.to,
      h1: e.isActive("heading", { level: 1 }),
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      quote: e.isActive("blockquote"),
      bullets: e.isActive("bulletList"),
      numbers: e.isActive("orderedList"),
      link: e.isActive("link")
    })
  });
  const run = () => editor.chain().focus();
  const [linking, setLinking] = useState(false);
  const [highlighting, setHighlighting] = useState(false);
  const [rovingIndex, setRovingIndex] = useState(0);

  // WAI-ARIA toolbar roving arrow-key navigation across toolbar buttons (skipping inputs like LinkField).
  const onToolbarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current === -1) return;
    e.preventDefault();
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? buttons.length - 1
          : (current + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  // Each writing style has its own tools (see WritingStyles in the design system).
  const bold = { key: "bold", label: "Bold", active: active.bold, onClick: () => run().toggleBold().run(), icon: <span className="font-serif text-[19px] font-semibold">B</span> };
  const italic = { key: "italic", label: "Italic", active: active.italic, onClick: () => run().toggleItalic().run(), icon: <span className="font-serif text-[19px] italic">I</span> };
  const highlight = { key: "highlight", label: "Highlight selected text", active: active.highlight || highlighting, onClick: () => setHighlighting((open) => !open), icon: <HighlighterIcon /> };
  const heading = (level: 1 | 2 | 3, label: string, text: string) => ({
    key: `h${level}`,
    label,
    active: active[`h${level}` as const],
    onClick: () => run().toggleHeading({ level }).run(),
    icon: <span className="text-[15px] font-semibold">{text}</span>
  });
  const quote = { key: "quote", label: "Quote", active: active.quote, onClick: () => run().toggleBlockquote().run(), icon: <QuoteIcon /> };
  const scene = { key: "scene", label: "Scene break", active: false, onClick: () => run().setHorizontalRule().run(), icon: <SceneBreakIcon /> };
  const indent = { key: "indent", label: "Indent line", active: false, onClick: () => run().indentLines().run(), icon: <IndentIcon /> };
  type ToolDef = { key: string; label: string; active: boolean; onClick: () => void; icon: ReactNode };
  const toolsFor: Record<PieceStyle, ToolDef[]> = {
    poem: [bold, italic, quote, scene, indent],
    story: [bold, italic, highlight, heading(1, "Chapter heading", "H"), quote, scene],
    notes: [
      bold,
      italic,
      highlight,
      { key: "bullets", label: "Bullet list", active: active.bullets, onClick: () => run().toggleBulletList().run(), icon: <BulletListIcon /> },
      { key: "numbers", label: "Numbered list", active: active.numbers, onClick: () => run().toggleOrderedList().run(), icon: <NumberedListIcon /> },
      { key: "link", label: "Link", active: active.link || linking, onClick: () => setLinking(!linking), icon: <LinkIcon /> },
      {
        key: "picture",
        label: "Picture",
        active: false,
        onClick: () => !pictures.busy && void pictures.choose(),
        icon: pictures.busy ? <Loader size={14} label="Adding the picture" /> : <PictureIcon />
      },
      quote,
      scene
    ]
  };

  // Desktop: when the tools and the words/save group don't fit on one line (Notes on a narrow paper), the bar
  // becomes two rows: the tools spread evenly on top, then a thin line, then word count and
  // save state at either end. Decided by measuring what the groups need, not by screen size.
  const bar = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const meta = useRef<HTMLDivElement>(null);
  const [twoRows, setTwoRows] = useState(false);
  useLayoutEffect(() => {
    const el = bar.current;
    const paper = el?.closest("main");
    if (!el || !paper) return;
    const measure = () => {
      if (!tools.current || !meta.current) return;
      // Measure natural widths of tools and meta items (excluding dividers), then add
      // divider + gap budget so twoRows never oscillates.
      const kidsOf = (group: HTMLElement) =>
        ([...group.children] as HTMLElement[]).filter((c) => c.getAttribute("aria-hidden") !== "true");
      const toolsKids = kidsOf(tools.current);
      const toolsWidth = toolsKids.reduce((w, c) => w + c.offsetWidth, 0) + Math.max(0, toolsKids.length - 1) * 6;
      const metaKids = kidsOf(meta.current);
      const metaWidth = metaKids.reduce((w, c) => w + c.offsetWidth, 0) + Math.max(0, metaKids.length - 1) * 29;
      const cs = getComputedStyle(el);
      const maxBarWidth = paper.clientWidth - 2 * (12 + 16);
      const room = maxBarWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      setTwoRows(toolsWidth + metaWidth + GROUP_GAP > room);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(paper);
    return () => observer.disconnect();
  }, [words, save, wide, style, language, active.h1, active.h2, active.h3]);

  // Word count, language (desktop; on phone it is in the top bar) and save state, separated by even gaps and dividers.
  const metaItems: Array<{ key: string; node: ReactNode }> = [
    {
      key: "words",
      node: (
        <span className="whitespace-nowrap text-ink-muted">
          {words} {words === 1 ? "word" : "words"}
        </span>
      )
    }
  ];
  if (wide) {
    metaItems.push({
      key: "language",
      node: <Dropdown label="Language" value={language} options={LANGUAGES} onChange={onLanguage} placement="up" align="end" pill={!twoRows} />
    });
  }
  // Desktop shows save status in TopBar; phone keeps it in Toolbar since TopBar omits it there.
  if (!wide && save !== "idle") {
    metaItems.push({
      key: "save",
      node: (
        <span className="flex items-center gap-2 whitespace-nowrap text-ink-muted">
          {(save === "refused" || save === "unsafe") ? <NoteIcon /> : <CheckCircleIcon saving={save === "saving"} />}
          {wide || (save === "refused" || save === "unsafe") ? <span>{SAVE_SHORT[save]}</span> : <span className="sr-only">{SAVE_SHORT[save]}</span>}
        </span>
      )
    });
  }

  // A message about a picture that couldn't be added: beside the tool bar, gone after a moment.
  const pictureNotice = pictures.notice && (
    <p
      role="status"
      className={`absolute z-10 m-0 flex max-w-[360px] items-center gap-2 rounded-md border border-line-strong bg-surface px-3 py-2 font-sans text-[13px] leading-5 text-ink shadow-[var(--shadow-menu)] ${
        wide ? "bottom-[calc(100%+8px)] left-3" : "top-[calc(100%+8px)] left-2"
      }`}
    >
      <NoteIcon size={16} />
      {pictures.notice}
    </p>
  );

  const currentBlock: BlockType = active.h1 ? "h1" : active.h2 ? "h2" : active.h3 ? "h3" : "paragraph";
  const setBlock = (next: BlockType) => {
    if (next === "paragraph") run().setParagraph().run();
    else run().setHeading({ level: next === "h1" ? 1 : next === "h2" ? 2 : 3 }).run();
  };
  const blockPicker = style === "notes" && (
    <>
      <Dropdown
        label="Text style"
        value={currentBlock}
        options={BLOCK_OPTIONS}
        onChange={setBlock}
        placement={wide ? "up" : "down"}
        align="start"
        restoreFocusOnPick={false}
        pill={wide && !twoRows}
        display={<span className="font-medium text-ink">{BLOCK_OPTIONS.find((o) => o.value === currentBlock)?.label}</span>}
      />
      <div aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-line" />
    </>
  );

  const scrollRow =
    "overflow-x-auto overflow-y-hidden touch-pan-x overscroll-x-contain px-1.5 [scrollbar-width:none] [mask-image:linear-gradient(to_right,transparent,black_12px,black_calc(100%-20px),transparent)] [&::-webkit-scrollbar]:hidden";
  const currentTools = toolsFor[style];
  const activeRoving = rovingIndex < currentTools.length ? rovingIndex : 0;
  const toolButtons = currentTools.map((t, i) => (
    <Tool
      key={t.key}
      label={t.label}
      wide={wide}
      active={t.active}
      tabIndex={i === activeRoving ? 0 : -1}
      onFocus={() => setRovingIndex(i)}
      onClick={t.onClick}
    >
      {t.icon}
    </Tool>
  ));
  const removeHighlight = style !== "poem" && active.highlight && active.selectionFrom !== active.selectionTo && (
    <RemoveHighlight editor={editor} from={active.selectionFrom} to={active.selectionTo} />
  );
  const highlightPanel = highlighting && style !== "poem" && (
    <div role="group" aria-label="Highlight selected text" onPointerDown={(event) => event.preventDefault()}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setHighlighting(false); } }}
      className={`absolute z-30 flex max-w-[calc(100vw-16px)] flex-wrap items-center rounded-[28px] border border-line bg-surface p-1 shadow-[var(--shadow-menu)] ${wide ? "bottom-[calc(100%+8px)] left-2" : "top-[calc(100%+8px)] left-2"}`}>
      <HighlightColors activeColor={editor.getAttributes("highlight").color} onHighlight={(color) => {
        if (!editor.state.selection.empty) editor.chain().focus().setMark("highlight", { color }).run();
        setHighlighting(false);
      }} />
      <Button aria-label="Remove highlight" title="Remove highlight" className={`${markupSwatchButton} text-ink-muted`} onClick={() => {
        if (!editor.state.selection.empty) editor.chain().focus().unsetMark("highlight").run();
        setHighlighting(false);
      }}><EraserIcon /></Button>
    </div>
  );

  // Phone: one row right under the top bar, always in the same place, so the keyboard never
  // covers it. The tools scroll sideways; at the end, word count and save state, or, while the
  // keyboard is up, a button to put it away (phone browsers have no key for that).
  if (!wide) {
    const typing = keyboardInset > 0;
    if (focusMode) {
      return typing ? (
        <div className="pointer-events-none absolute right-3 bottom-3 z-20 flex">
          <div className="pointer-events-auto rounded-md border border-line bg-surface shadow-[var(--shadow-control)]">
            <Tool label="Hide keyboard" wide={false} onClick={() => editor.commands.blur()}>
              <KeyboardDownIcon />
            </Tool>
          </div>
        </div>
      ) : null;
    }
    return (
      <div
        role="toolbar"
        aria-label="Formatting"
        onKeyDown={onToolbarKeyDown}
        className="relative z-10 flex h-12 shrink-0 items-center border-b border-line bg-surface pr-2 pl-1"
      >
        <div className={`flex min-w-0 flex-1 items-center gap-1 ${scrollRow}`}>
          {blockPicker}
          {toolButtons}
        </div>
        <div aria-hidden="true" className="mx-1.5 h-6 w-px shrink-0 bg-line" />
        {typing ? (
          <Tool label="Hide keyboard" wide={false} onClick={() => editor.commands.blur()}>
            <KeyboardDownIcon />
          </Tool>
        ) : (
          <div className="flex shrink-0 items-center gap-2.5 text-[13px]">
            {metaItems.map((item) => (
              <Fragment key={item.key}>{item.node}</Fragment>
            ))}
          </div>
        )}
        {linking && style === "notes" && (
          <LinkField editor={editor} className="absolute top-[calc(100%+8px)] right-2 left-2 max-w-[360px]" onDone={() => setLinking(false)} />
        )}
        {pictureNotice}
        {highlightPanel}
        {removeHighlight}
      </div>
    );
  }

  // Keep the paper's `--ink-toolbar-clearance` synced with the floating bar's live height
  // so anything anchored at the bottom of the paper (like UpdateNotice) clears it automatically.
  useEffect(() => {
    const el = bar.current;
    const paper = el?.closest("main");
    if (!el || !paper || !wide || tucked) {
      paper?.style.removeProperty("--ink-toolbar-clearance");
      return;
    }
    const update = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      paper.style.setProperty("--ink-toolbar-clearance", `${h + 36}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      observer.disconnect();
      paper.style.removeProperty("--ink-toolbar-clearance");
    };
  }, [wide, tucked]);

  // Desktop: compact centered floating pill at the bottom of the paper (expands to a two-row bar
  // when Notes' many tools need extra room on a narrow paper).
  return (
    <>
      <div
        ref={bar}
        role="toolbar"
        aria-label="Formatting"
        onKeyDown={onToolbarKeyDown}
        inert={tucked}
        className={`absolute z-10 bottom-3.5 left-1/2 box-border flex -translate-x-1/2 flex-wrap items-center border border-[var(--glass-border)] bg-[var(--glass-bg)] shadow-[var(--shadow-glass)] backdrop-blur-md backdrop-saturate-110 ${SLIDE} ${
          twoRows
            ? "w-[calc(100%-2*(var(--scrollbar-w)+16px))] min-h-14 rounded-bar px-3 py-1"
            : "w-max max-w-[calc(100%-2*(var(--scrollbar-w)+16px))] min-h-12 gap-3 rounded-full px-2.5 py-1"
        } ${
          tucked ? "pointer-events-none translate-y-[calc(100%+20px)] opacity-0" : "translate-y-0 opacity-100"
        }`}
      >
        {/* In two rows (Notes' many tools on a narrow paper) the tools spread across the top and
            scroll sideways only if even that is too narrow. */}
        <div ref={tools} className={`flex items-center gap-1 ${twoRows ? "w-full justify-between overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" : ""}`}>
          {blockPicker}
          {toolButtons}
        </div>
        {linking && style === "notes" && <LinkField editor={editor} onDone={() => setLinking(false)} />}
        {pictureNotice}
        {highlightPanel}
        {removeHighlight}
        {!twoRows && <div aria-hidden="true" className="h-5 w-px shrink-0 bg-line" />}
        <div ref={meta} className={`flex items-center ${twoRows ? "mt-1 h-10 w-full justify-between border-t border-line px-1" : "gap-3 text-[13px]"}`}>
          {metaItems.map((item, i) => (
            <Fragment key={item.key}>
              {/* On one line, a thin divider sits between neighbours (never at the ends). */}
              {i > 0 && !twoRows && <div aria-hidden="true" className="h-5 w-px shrink-0 bg-line" />}
              {item.node}
            </Fragment>
          ))}
          <button
            type="button"
            onClick={() => setTucked(true)}
            aria-label="Hide the tool bar"
            title="Hide the tool bar"
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
          >
            <ChevronIcon size={13} />
          </button>
        </div>
      </div>
      {/* Slid down by the writer: a small tab at the bottom edge brings the bar back. */}
      {tucked && (
        <button
          type="button"
          onClick={() => setTucked(false)}
          aria-label="Show the tool bar"
          title="Show the tool bar"
          className="absolute bottom-0 left-1/2 flex h-7 w-14 -translate-x-1/2 cursor-pointer items-center justify-center rounded-t-lg border border-b-0 border-[var(--glass-border)] bg-[var(--glass-bg)] p-0 text-ink-muted shadow-[var(--shadow-glass)] backdrop-blur-md backdrop-saturate-110 transition-colors duration-150 hover:bg-row-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
        >
          <ChevronIcon size={14} up />
        </button>
      )}
    </>
  );
}
