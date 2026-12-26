import type { PieceLanguage, PieceStyle } from "@ink/schemas";
import { useEffect, useRef, useState } from "react";
import { CloudIcon, FocusIcon, HistoryIcon, MenuIcon } from "./icons";
import { ConnectionsButton } from "./ConnectionsButton";
import { Dropdown } from "./Dropdown";
import { STYLES } from "./StyleCards";
import { QuietNote } from "../ui/QuietNote";
import { LANGUAGES } from "./Toolbar";
import type { SaveState } from "./usePieceSave";

const SAVE_LONG = {
  idle: "",
  saving: "Saving…",
  saved: "Saved just now",
  device: "Saved on this device",
  unsafe: "This device couldn’t save your latest changes. Keep this page open while Ink retries.",
  refused: "Ink couldn’t save this piece. It’s kept on this device."
} as const;

type Props = {
  wide: boolean;
  season: string;
  /** When the piece was written and last edited; shown beside the name on desktop (phone shows it in Echoes). */
  dates: string | null;
  /** The writer's title, if they gave one. */
  title: string | null;
  /** The piece's opening line, shown while it has no title. */
  firstLine: string;
  onRename: (title: string | null) => void;
  /** The piece's language: on phone it is chosen here (the tool bar has no room for it). */
  language: PieceLanguage;
  onLanguage: (language: PieceLanguage) => void;
  /** The piece's writing style, switchable any time; null while the blank page offers the cards. */
  style: PieceStyle | null;
  previewStyles?: boolean;
  onStyle: (style: PieceStyle) => void;
  save: SaveState;
  /** Echoes is open (the mark stays put, joined). */
  panelOpen: boolean;
  /** Opens the panel, or closes it if it is open. */
  onPanelToggle?: () => void;
  /** Piece history tab is open in the right panel (desktop icon state). */
  historyOpen?: boolean;
  /** Opens or toggles the History tab on desktop when the piece exists on the server. */
  onHistoryToggle?: () => void;
  /** ☰: always on phone; on desktop while the menu is closed. */
  showMenuButton: boolean;
  onMenu: () => void;
  /** A short sentence about something that just happened: it takes the place of the name for a moment. */
  note: string | null;
  hasCover?: boolean;
  onFocus?: () => void;
};

const iconButton =
  "flex cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink transition-colors duration-150 hover:bg-row-hover motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export function TopBar({
  wide,
  season,
  dates,
  title,
  firstLine,
  onRename,
  language,
  onLanguage,
  style,
  previewStyles,
  onStyle,
  save,
  panelOpen,
  onPanelToggle,
  historyOpen = false,
  onHistoryToggle,
  showMenuButton,
  onMenu,
  note,
  hasCover = false,
  onFocus
}: Props) {
  return (
    <div className={`flex shrink-0 items-center justify-between gap-2 ${!wide || !hasCover ? "border-b border-line" : ""} ${wide ? "h-14 pr-4 pl-4" : "writing-header h-[52px] pr-1.5 pl-1"}`}>
      <div className={`flex min-w-0 flex-1 items-center ${wide ? "gap-2.5" : "gap-1.5"}`}>
        {showMenuButton && (
          <button type="button" onClick={onMenu} aria-label="Open menu" className={`touch-44 h-10 w-10 shrink-0 ${iconButton}`}>
            <MenuIcon />
          </button>
        )}
        {/* Phone: no room for the season, so the name gets it all (the menu still shows it). */}
        {wide && !note && (
          <>
            <span className={`whitespace-nowrap ${showMenuButton ? "" : "pl-2.5"}`}>{season}</span>
            <span className="text-ink-muted">/</span>
          </>
        )}
        {note ? (
          <span className={showMenuButton ? "" : "pl-2.5"}>
            <QuietNote>{note}</QuietNote>
          </span>
        ) : (
          <PieceName title={title} firstLine={firstLine} onRename={onRename} />
        )}
        {wide && !note && dates && <span className="min-w-0 truncate pl-1 text-[13px] text-ink-muted">{dates}</span>}
      </div>
      <div className={`flex shrink-0 items-center text-[13px] text-ink-muted ${wide ? "gap-2" : "gap-[6px]"}`}>
        {wide && save !== "idle" && (
          <>
            <span aria-live="polite">{SAVE_LONG[save]}</span>
            <span className="text-ink">
              <CloudIcon />
            </span>
          </>
        )}
        {(style || previewStyles) && (
          <Dropdown
            label="Writing style"
            tourTarget="styles"
            value={style}
            options={STYLES}
            onChange={onStyle}
            restoreFocusOnPick={previewStyles ?? false}
            placement="down"
            align="end"
            display={<span className="font-medium text-ink">{STYLES.find((s) => s.value === style)?.label ?? "Style"}</span>}
          />
        )}
        {/* Phone: the tool bar has no room for the language, so it is chosen here, shown short. */}
        {!wide && (
          <Dropdown
            label="Language"
            abbreviation={SHORT[language]}
            value={language}
            options={LANGUAGES}
            onChange={onLanguage}
            placement="down"
            align="end"
            display={<span className="font-medium">{SHORT[language]}</span>}
          />
        )}
        {wide && onHistoryToggle && (
          <button
            type="button"
            onClick={onHistoryToggle}
            aria-label="History"
            aria-pressed={historyOpen}
            title={historyOpen ? "Hide history" : "History"}
            className={`${iconButton} touch-44 h-9 w-9 border ${
              historyOpen
                ? "border-accent/30 bg-accent-soft text-accent"
                : "border-transparent text-ink-muted hover:text-ink"
            }`}
          >
            <HistoryIcon />
          </button>
        )}
        {onPanelToggle && <ConnectionsButton open={panelOpen} onToggle={onPanelToggle} />}
        {onFocus && (
          <button
            type="button"
            onClick={onFocus}
            data-tour="focus"
            aria-label="Focus"
            title="Focus"
            className={`${iconButton} touch-44 h-9 w-9 text-ink-muted hover:text-ink`}
          >
            <FocusIcon />
          </button>
        )}
      </div>
    </div>
  );
}

// The language as it shows on the phone's top bar.
const SHORT: Record<PieceLanguage, string> = { en: "EN", hi: "हि", "hi-Latn": "Hing", mixed: "Mix" };

// The piece's name: click it and type, like editing text. Enter or clicking away keeps it,
// Escape puts it back, and an empty name falls back to the first line.
function PieceName({
  title,
  firstLine,
  onRename
}: {
  title: string | null;
  firstLine: string;
  onRename: (title: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const shown = title ?? (firstLine || "Untitled");

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const commit = () => {
    if (cancelled.current) return;
    const next = value.trim().slice(0, 200) || null;
    setEditing(false);
    if (next !== title) onRename(next);
  };

  if (!editing) {
    return (
      <button
        type="button"
        aria-label={`Rename: ${shown}`}
        onClick={() => {
          setValue(title ?? "");
          cancelled.current = false;
          setEditing(true);
        }}
        className="touch-44 min-w-0 cursor-text truncate rounded-md border-0 bg-transparent px-1 py-0.5 text-left text-ink decoration-line-strong underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {shown}
      </button>
    );
  }

  return (
    <input
      ref={input}
      aria-label="Name of this piece"
      value={value}
      placeholder={firstLine || "Untitled"}
      maxLength={200}
      size={Math.max(8, (value || firstLine || "Untitled").length + 1)}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          setEditing(false);
        }
      }}
      className="max-w-[50vw] min-w-0 rounded-md border-0 bg-surface-hover px-1 py-0.5 font-sans text-[14px] text-ink outline-none placeholder:text-ink-muted"
    />
  );
}
