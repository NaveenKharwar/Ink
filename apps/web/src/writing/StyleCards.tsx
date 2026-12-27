import type { PieceStyle } from "@ink/schemas";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../ui/Button";
import { ConnectionsMark } from "./ConnectionsMark";
import { SearchIcon } from "./icons";

/**
 * Each style's art, in layers of the same size so they line up: the still `painting`, and an
 * optional cut-out `piece` (the flower, the lamp's flame, the cup) that moves gently. `at` is
 * where the moving part sits, in % of the picture.
 */
type Art = { painting: string; piece?: string; motion: "sway" | "flicker" | "steam"; at: { x: number; y: number } };
export const STYLES: Array<{ value: PieceStyle; label: string; hint: string; start: string; art: Art }> = [
  {
    value: "poem",
    label: "Poem",
    hint: "Lines and stanzas",
    start: "Start a poem",
    art: { painting: "/styles/poem.webp", piece: "/styles/poem-flower.webp", motion: "sway", at: { x: 51, y: 61 } }
  },
  {
    value: "story",
    label: "Story",
    hint: "Indented paragraphs",
    start: "Start a story",
    art: { painting: "/styles/story.webp", piece: "/styles/story-flame.webp", motion: "flicker", at: { x: 49.5, y: 58 } }
  },
  {
    value: "notes",
    label: "Notes",
    hint: "Headings and lists",
    start: "Start a note",
    art: { painting: "/styles/notes.webp", motion: "steam", at: { x: 50, y: 58 } }
  }
];

function StyleThumbArt({ art }: { art: Art }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span aria-hidden="true" className="style-card-art" />;
  const at = { "--at-x": `${art.at.x}%`, "--at-y": `${art.at.y}%` } as React.CSSProperties;
  return (
    <span aria-hidden="true" className={`style-card-art motion-${art.motion}`} style={at}>
      <img src={art.painting} onError={() => setFailed(true)} alt="" className="block h-full w-full object-cover" />
      {art.piece && <img src={art.piece} onError={() => setFailed(true)} alt="" className="style-card-piece pointer-events-none absolute inset-0 block h-full w-full object-cover" />}
      {art.motion === "flicker" && <span className="style-card-glow" />}
      {art.motion === "steam" && (
        <svg className="style-card-steam" viewBox="0 0 60 90" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
          <path d="M22 88c-6-12 8-18 2-30s6-18 0-30" />
          <path d="M32 88c-6-12 8-18 2-30s6-18 0-30" />
          <path d="M42 88c-6-12 8-18 2-30s6-18 0-30" />
        </svg>
      )}
    </span>
  );
}

export function StyleCards({ inFocus = false, onPick }: { inFocus?: boolean; onPick: (style: PieceStyle) => void }) {
  const [selected, setSelected] = useState<PieceStyle | null>(null);
  const [notice, setNotice] = useState("");
  const drawer = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const current = STYLES.find(({ value }) => value === selected);

  // Keep the choices in view when the paper shrinks or the preview grows.
  useLayoutEffect(() => {
    const root = drawer.current;
    const panel = sheet.current;
    if (!root || !panel) return;
    if (notice) {
      root.scrollTop = 0;
      return;
    }
    const align = () => {
      const available = root.clientHeight - parseFloat(getComputedStyle(root).paddingTop);
      if (panel.clientHeight <= available) {
        root.scrollTop = root.scrollHeight;
      } else if (!panel.contains(document.activeElement)) {
        root.scrollTop = root.scrollHeight - panel.offsetHeight;
      }
    };
    align();
    const resize = new ResizeObserver(align);
    resize.observe(root);
    resize.observe(panel);
    return () => resize.disconnect();
  }, [selected, notice]);

  // Leave shortcuts, title editing, menus and the clipboard contents alone.
  useEffect(() => {
    const onInput = (event: KeyboardEvent | ClipboardEvent | CompositionEvent) => {
      const root = drawer.current;
      if (!root || event.defaultPrevented || root.closest("[inert]")) return;
      if (event.target !== document.body && !root.contains(event.target as Node)) return;
      if (document.querySelector('[role="dialog"], dialog[open], [role="menu"], [role="listbox"]')) return;
      if (event instanceof KeyboardEvent) {
        if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
        if (event.key === "Escape" && current) {
          event.preventDefault();
          root.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
          setSelected(null);
          setNotice("");
          return;
        }
        // A space in an attempted sentence must not activate the focused button.
        if (notice && event.key === " ") event.preventDefault();
        if (event.key.length !== 1 || event.key === " ") return;
      }
      const action = current?.start ?? "Choose a style";
      setNotice(event.type === "paste" ? action + ", then paste again." : action + " before typing.");
    };
    document.addEventListener("keydown", onInput);
    document.addEventListener("paste", onInput);
    document.addEventListener("compositionstart", onInput);
    return () => {
      document.removeEventListener("keydown", onInput);
      document.removeEventListener("paste", onInput);
      document.removeEventListener("compositionstart", onInput);
    };
  }, [current, notice]);

  return (
    <div className="style-start" data-focus={inFocus} ref={drawer}>
      <div className="style-preview" role="status">
        {notice ? <p className="m-0 font-sans text-[13px] leading-[1.55] text-ink-muted">{notice}</p> : (
          <>
            {selected === null && (
              <ul className="m-0 mx-auto flex max-w-[360px] list-none flex-col gap-5 border-l border-line p-0 pl-5 font-sans text-[12.5px] leading-[1.45] text-ink-muted">
                <li className="grid grid-cols-[18px_minmax(0,1fr)] gap-x-3">
                  <span className="mt-0.5 flex h-4 w-[18px] items-center justify-center text-ink-muted" aria-hidden="true">
                    <SearchIcon size={15} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-medium text-ink-muted">
                      <span>Search</span>
                      <kbd className="hidden rounded-sm border border-line bg-sheet px-1 py-0.5 font-sans text-[10.5px] leading-none font-normal text-ink-muted wide:[@media(pointer:fine)]:inline">
                        {typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K"}
                      </kbd>
                    </div>
                    <p className="mt-0.5 mb-0 text-ink-muted">
                      <span className="hidden wide:[@media(pointer:fine)]:inline">Find by word or meaning, in any language</span>
                      <span className="inline wide:[@media(pointer:fine)]:hidden">Open the menu to search in any language</span>
                    </p>
                  </div>
                </li>
                <li className="grid grid-cols-[18px_minmax(0,1fr)] gap-x-3">
                  <span className="mt-0.5 flex h-4 w-[18px] items-center justify-center font-mono text-[14px] leading-none text-ink-muted" aria-hidden="true">/</span>
                  <div className="min-w-0">
                    <div className="font-medium text-ink-muted">Slash commands</div>
                    <p className="mt-0.5 mb-0 text-ink-muted">
                      <span className="hidden wide:[@media(pointer:fine)]:inline">Type / in Story or Notes for headings and lists</span>
                      <span className="inline wide:[@media(pointer:fine)]:hidden">Tap / in Story or Notes for headings and lists</span>
                    </p>
                  </div>
                </li>
                <li className="grid grid-cols-[18px_minmax(0,1fr)] gap-x-3">
                  <span className="mt-0.5 flex h-4 w-[18px] items-center justify-center text-ink-muted" aria-hidden="true">
                    <ConnectionsMark state="rest" size={16} tone="muted" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-medium text-ink-muted">Echoes</div>
                    <p className="mt-0.5 mb-0 text-ink-muted">
                      <span className="hidden wide:[@media(pointer:fine)]:inline">Open while writing to see related pieces</span>
                      <span className="inline wide:[@media(pointer:fine)]:hidden">Tap while writing to see related pieces</span>
                    </p>
                  </div>
                </li>
              </ul>
            )}
            {selected === "poem" && (
              <p className="m-0 border-l-[3px] border-stanza pl-5 font-sans text-[13px] leading-[1.6] text-ink-muted">
                Enter starts a new line.<br />A blank line starts a new stanza.
              </p>
            )}
            {selected === "story" && (
              <div className="border-l border-line pl-4 font-sans text-[13px] leading-[1.6] text-ink-muted">
                <p className="m-0">Enter starts a new paragraph.</p>
                <p className="m-0 indent-[1.5em]">The first line indents like this.</p>
              </div>
            )}
            {selected === "notes" && (
              <div className="border-l border-line pl-4 font-sans text-[13px] leading-[1.6] text-ink-muted">
                <p className="m-0 font-medium">Type / to add</p>
                <ul className="m-0 mt-0.5 list-disc pl-[1.4em]">
                  <li>Headings and lists</li>
                  <li>Pictures and quotes</li>
                </ul>
              </div>
            )}
          </>
        )}
      </div>
      <div className="style-drawer" ref={sheet} onPointerDown={(event) => event.stopPropagation()}>
        <h2 tabIndex={-1} data-style-heading="" className="font-display text-[1.1875rem] leading-[1.3] font-normal text-balance text-ink">What are you writing?</h2>
        <div className="style-choices" role="group" aria-label="How do you want to write?">
          {STYLES.map(({ value, label, hint, art }) => (
            <button
              key={value}
              type="button"
              className="style-card"
              aria-pressed={value === selected}
              onFocus={() => setNotice("")}
              onClick={() => {
                setNotice("");
                setSelected(value === selected ? null : value);
              }}
            >
              <StyleThumbArt art={art} />
              {value === selected && <span aria-hidden="true" className="style-check">✓</span>}
              <span className="style-caption">
                <span className="style-name">{label}</span>
                <span className="style-hint">{hint}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="style-action-shell" data-open={Boolean(current)}>
          <div className="style-action-inner">
            {current && (
              <div className="style-action">
                <span className="style-action-note text-[12.5px] text-ink-muted">You can switch anytime</span>
                <Button look="main" className="style-action-button" onFocus={() => setNotice("")} onClick={() => onPick(current.value)}>
                  {current.start}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
