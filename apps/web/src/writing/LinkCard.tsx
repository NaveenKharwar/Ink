import { getMarkRange, type Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useEffect, useReducer, useState } from "react";
import { createPortal } from "react-dom";
import { isFollowable } from "../lib/link";
import { LinkField } from "./LinkField";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
// On a touch screen each control also gets a 44px hit area (touch-44), without changing its look.
const action = `touch-44 h-8 cursor-pointer rounded-md border-0 bg-transparent px-2.5 text-[13px] text-ink/70 transition-colors duration-150 hover:text-ink motion-reduce:transition-none ${focusRing}`;

// The card's widest size, and the room it always keeps from the window's edges.
const CARD_WIDTH = 360;
const EDGE = 12;

// When the cursor is on a link, a small card appears just under it, as in other editors: the
// address (opens in a new tab), Edit (change it in place) and Remove (back to plain words).
// An address that isn't a web page or an email is shown as plain words, never as a link.
// Clicking a link while writing never jumps away; the card is how you follow it.
export function LinkCard({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const onLink = e.isActive("link") && e.state.selection.empty;
      // The card sits under the start of the linked words, wherever the cursor is inside them.
      const range = onLink ? getMarkRange(e.state.selection.$from, e.schema.marks.link!) : undefined;
      return {
        href: onLink ? ((e.getAttributes("link").href as string | undefined) ?? null) : null,
        at: range?.from ?? e.state.selection.from,
        focused: e.isFocused
      };
    }
  });
  const [editing, setEditing] = useState(false);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  // The card sits by the link on screen, so it follows the page when it scrolls or resizes.
  const [, reposition] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, []);
  // Leaving the link or moving to a different link resets editing & dismissal.
  useEffect(() => {
    if (!state.href) setEditing(false);
    setDismissedAt(null);
  }, [state.href, state.at]);

  const shown = Boolean(state.href && (state.focused || editing) && dismissedAt !== state.at);
  // Pressing Escape on an open Link card dismisses it without exiting Focus mode.
  useEffect(() => {
    if (!shown || editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      setDismissedAt(state.at);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [shown, editing, state.at]);

  if (!shown || !state.href) return null;
  // Never wider than the window (less a margin on each side), and always kept inside the visual viewport.
  const vv = window.visualViewport;
  const vvLeft = vv?.offsetLeft ?? 0;
  const vvTop = vv?.offsetTop ?? 0;
  const vvW = vv?.width ?? window.innerWidth;
  const vvH = vv?.height ?? window.innerHeight;
  const width = Math.min(CARD_WIDTH, vvW - 2 * EDGE);
  const spot = editor.view.coordsAtPos(state.at);
  const left = Math.max(vvLeft + EDGE, Math.min(spot.left, vvLeft + vvW - width - EDGE));
  const cardH = editing ? 54 : 46;
  const above = spot.bottom + 6 + cardH > vvTop + vvH - EDGE && spot.top - 6 - cardH >= vvTop + EDGE;
  const top = above
    ? spot.top - 6
    : Math.max(vvTop + EDGE, Math.min(spot.bottom + 6, vvTop + vvH - cardH - EDGE));
  const place = { position: "fixed" as const, top, left, ...(above ? { transform: "translateY(-100%)" } : {}) };

  // Drawn at the top of the page (not inside the sliding panels, whose movement would throw
  // the position off), so it lands exactly under the link.
  if (editing) {
    return createPortal(
      <div style={{ ...place, width }}>
        <LinkField editor={editor} className="relative w-full" onDone={() => setEditing(false)} />
      </div>,
      document.body
    );
  }

  return createPortal(
    <div
      role="group"
      aria-label="Link"
      style={{ ...place, maxWidth: width }}
      className="z-30 flex items-center gap-1 rounded-md border border-line-strong bg-surface p-1 shadow-[0_8px_24px_rgba(0,0,0,0.10)]"
      // Clicking the card keeps the cursor where it is in the writing.
      onMouseDown={(e) => e.preventDefault()}
    >
      {isFollowable(state.href) ? (
        <a
          href={state.href}
          target="_blank"
          rel="noopener noreferrer"
          className={`touch-44 min-w-0 truncate rounded-md px-2 py-1 text-[13px] text-accent underline underline-offset-2 ${focusRing}`}
        >
          {state.href.replace(/^https?:\/\//, "")}
        </a>
      ) : (
        <span className="min-w-0 truncate px-2 py-1 text-[13px] text-ink-muted">{state.href}</span>
      )}
      <div aria-hidden="true" className="h-5 w-px shrink-0 bg-line" />
      <button type="button" className={action} onClick={() => setEditing(true)}>
        Edit
      </button>
      <button type="button" className={action} onClick={() => editor.chain().focus().extendMarkRange("link").unsetLink().run()}>
        Remove
      </button>
    </div>,
    document.body
  );
}
