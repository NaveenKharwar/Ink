import type { PieceStyle } from "@ink/schemas";
import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { matchSlashQuery, slashItemsForStyle, type SlashActionId, type SlashItem } from "../editor/slash";
import { BulletListIcon, NumberedListIcon, PictureIcon, QuoteIcon, SceneBreakIcon } from "./icons";

type Props = {
  editor: Editor | null;
  style: PieceStyle;
  onPickPicture: () => void;
};

type MenuState = {
  from: number;
  to: number;
  items: SlashItem[];
  left: number;
  top: number;
  above: boolean;
};

function itemIcon(id: SlashActionId, style: PieceStyle) {
  switch (id) {
    case "h1":
      return <span className="font-sans text-[13px] font-semibold">{style === "story" ? "H" : "H1"}</span>;
    case "h2":
      return <span className="font-sans text-[13px] font-semibold">H2</span>;
    case "h3":
      return <span className="font-sans text-[13px] font-semibold">H3</span>;
    case "bullets":
      return <BulletListIcon />;
    case "numbers":
      return <NumberedListIcon />;
    case "quote":
      return <QuoteIcon />;
    case "scene":
      return <SceneBreakIcon />;
    case "picture":
      return <PictureIcon />;
  }
}

/**
 * Slash command menu (`/`) for Notes and Story. Opens at the caret when `/` is typed
 * at the start of a line or after whitespace, and offers only blocks valid in that style.
 */
export function SlashMenu({ editor, style, onPickPicture }: Props) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [active, setActive] = useState(0);
  const dismissedFrom = useRef<number | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const runAction = (state: MenuState, item: SlashItem) => {
    if (!editor) return;
    const range = { from: state.from, to: state.to };
    setMenu(null);
    dismissedFrom.current = null;
    if (item.id === "picture") {
      editor.chain().focus().deleteRange(range).run();
      onPickPicture();
      return;
    }
    const chain = editor.chain().focus().deleteRange(range);
    switch (item.id) {
      case "h1":
        chain.setHeading({ level: 1 }).run();
        break;
      case "h2":
        chain.setHeading({ level: 2 }).run();
        break;
      case "h3":
        chain.setHeading({ level: 3 }).run();
        break;
      case "bullets":
        chain.toggleBulletList().run();
        break;
      case "numbers":
        chain.toggleOrderedList().run();
        break;
      case "quote":
        chain.toggleBlockquote().run();
        break;
      case "scene":
        chain.setHorizontalRule().run();
        break;
    }
  };

  useEffect(() => {
    if (!editor || style === "poem") {
      setMenu(null);
      return;
    }

    const compute = () => {
      if (!editor.isFocused) {
        setMenu(null);
        return;
      }
      const { selection } = editor.state;
      if (!selection.empty) {
        setMenu(null);
        return;
      }
      const { $from } = selection;
      if ($from.parent.type.name !== "paragraph" && $from.parent.type.name !== "heading") {
        setMenu(null);
        return;
      }
      const blockStart = $from.start();
      const textBefore = editor.state.doc.textBetween(blockStart, $from.pos, "\n", "\0");
      const match = matchSlashQuery(textBefore);
      if (!match) {
        dismissedFrom.current = null;
        setMenu(null);
        return;
      }
      const from = blockStart + match.offset;
      if (dismissedFrom.current === from) {
        setMenu(null);
        return;
      }
      const items = slashItemsForStyle(style, match.query);
      if (items.length === 0) {
        setMenu(null);
        return;
      }
      const coords = editor.view.coordsAtPos(from);
      const menuW = 248;
      const maxH = Math.min(items.length * 42 + 12, 320);
      const above = coords.bottom + maxH + 12 > window.innerHeight && coords.top - maxH - 8 > 8;
      const left = Math.max(12, Math.min(coords.left, window.innerWidth - menuW - 12));
      const top = above ? coords.top - 6 : coords.bottom + 6;
      setMenu({ from, to: $from.pos, items, left, top, above });
      setActive((prev) => (prev >= items.length ? 0 : prev));
    };

    compute();
    editor.on("selectionUpdate", compute);
    editor.on("update", compute);
    editor.on("blur", compute);
    return () => {
      editor.off("selectionUpdate", compute);
      editor.off("update", compute);
      editor.off("blur", compute);
    };
  }, [editor, style]);

  useEffect(() => {
    if (!editor || !menu) return;
    const dom = editor.view.dom;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setActive((i) => (i + 1) % menu.items.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setActive((i) => (i - 1 + menu.items.length) % menu.items.length);
      } else if (e.key === "Enter" || e.key === "Tab") {
        const chosen = menu.items[active];
        if (!chosen) return;
        e.preventDefault();
        e.stopPropagation();
        runAction(menu, chosen);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismissedFrom.current = menu.from;
        setMenu(null);
      }
    };
    dom.addEventListener("keydown", onKeyDown, { capture: true });
    return () => dom.removeEventListener("keydown", onKeyDown, { capture: true });
  });

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!menu) return null;

  return createPortal(
    <div
      style={{ left: menu.left, top: menu.top }}
      className={`fixed z-40 w-[248px] overflow-hidden rounded-panel border border-line-strong bg-surface p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.10)] ${
        menu.above ? "-translate-y-full" : ""
      }`}
    >
      <ul ref={listRef} role="listbox" aria-label="Insert block" className="m-0 max-h-[308px] list-none overflow-y-auto p-0">
        {menu.items.map((item, i) => (
          <li key={item.id} id={`slash-option-${item.id}`} role="option" aria-selected={i === active} data-index={i}>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => active !== i && setActive(i)}
              onClick={() => runAction(menu, item)}
              className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md border-0 px-2.5 py-2 text-left transition-colors duration-100 motion-reduce:transition-none ${
                i === active ? "bg-surface-hover text-ink" : "bg-transparent text-ink/80 hover:bg-surface-hover hover:text-ink"
              }`}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border border-line bg-ground/60 text-ink">
                {itemIcon(item.id, style)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-sans text-[13px] leading-4 font-medium">{item.label}</span>
                <span className="block truncate font-sans text-[11px] leading-3.5 text-ink-muted">{item.hint}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>,
    document.body
  );
}
