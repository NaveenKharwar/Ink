import type { RelatedNote } from "@ink/schemas";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { pieces } from "../lib/api";
import { KEPT_OUT_BODY, MEMORY_LABEL, memoryHint } from "../lib/keepOut";
import { noteLabel, seasonColorVar } from "../lib/related";
import { deviceTimeZone, type SeasonSet } from "../lib/seasons";
import { ChevronIcon, CloseIcon } from "./icons";
import { DeletePiece } from "./DeletePiece";
import { PieceHistory } from "./PieceHistory";
import { RelatedNoteView } from "./RelatedNoteView";
import { useDismissals, useRelated } from "./useRelated";
import type { PieceBridge } from "../lib/versionDiff";
import { FadeScroll } from "../ui/FadeScroll";
import { MenuDivider, MenuFoot, MenuRow, MenuSwitch } from "../ui/MenuRow";
import { EchoesSkeleton } from "../ui/Skeleton";

const RELATED_SHOWN = 3;

type Props = {
  phone?: boolean;
  /** Flush full-height right sheet in Focus mode on desktop (no top/bottom inset or rounded corners). */
  fullHeight?: boolean;
  /** The piece being written; none on screens that are not a piece. */
  pieceId: string | null;
  /** When the piece was written and last edited, shown at the foot on phone (desktop has it in the top bar). */
  dates?: string | null;
  /** The piece is already on the server (opened, not a new blank page). */
  exists: boolean;
  seasonSet: SeasonSet;
  onClose: () => void;
  /** The panel is on show (it slides in and out of view without unmounting). */
  shown?: boolean;
  touring?: boolean;
  /** The note that was just read, now that its words are no longer beside the page: shown chosen. */
  chosen?: string | null;
  /** The pieces open in the reading paper right now (desktop, while it is on screen). */
  reading?: string[];
  /** Reads an older piece beside the page (desktop) or as the next screen (phone). */
  onOpenBeside: (note: RelatedNote) => void;
  userId: string;
  /** The writer deleted this piece from the foot of the panel. */
  onDeleted: () => void;
  /** Active view inside the right sheet: Echoes or piece History. */
  tab?: "echoes" | "history";
  onTabChange?: (tab: "echoes" | "history") => void;
  pieceBridge?: PieceBridge | null;
  onQuietNote?: (text: string) => void;
  saveTick?: number;
};

const focus = "focus-ring";

// The dotted-underline link ("Show 2 more", "Undo").
const linkClass =
  `relative cursor-pointer border-0 border-b-[1.5px] border-dotted border-accent bg-transparent p-0 text-[14px] text-accent before:absolute before:-inset-x-3 before:-inset-y-[14px] before:content-[''] ${focus}`;

// Echoes: older writing beside the piece, as plain notes under heading bars. Related
// (soft blue: it leads to other writing), Forgotten (old pieces not edited for a long while) and
// Loose lines (short ones). The panel is the only card; nothing inside it is boxed. A section with
// nothing close is not shown at all. Below a divider the foot holds the piece's
// own options: a switch for whether Ink remembers it, then, set apart, Delete. A kept-out piece has no
// notes, and the panel says so.
export function EchoesPanel({ phone = false, fullHeight = false, shown = true, touring = false, chosen = null, pieceId, dates = null, exists, seasonSet, reading = [], onClose, onOpenBeside, userId, onDeleted, tab = "echoes", onTabChange, pieceBridge = null, onQuietNote, saveTick = 0 }: Props) {
  const found = useRelated(pieceId, exists, shown);
  const dismissals = useDismissals(pieceId);
  const [selected, setSelected] = useState<string | null>(null);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState(false);
  // What the writer just chose, until the server's answer says the same (so the panel never waits on it).
  const [keepChoice, setKeepChoice] = useState<boolean | null>(null);
  const timeZone = deviceTimeZone();
  const panel = useRef<HTMLElement>(null);
  const wasShown = useRef(shown);
  useEffect(() => {
    if (shown && !touring && !wasShown.current) {
      requestAnimationFrame(() => {
        if (!panel.current?.contains(document.activeElement)) {
          panel.current?.querySelector<HTMLElement>('[aria-label="Close panel"]')?.focus({ preventScroll: true });
        }
      });
    }
    wasShown.current = shown;
  }, [shown, touring]);

  // The note just read stays chosen when the reading paper is not beside the page (the phone's
  // reader closed, or a narrow window gave the room back): its dash, the others muted.
  useEffect(() => {
    if (chosen) setSelected(chosen);
  }, [chosen]);

  // Coming back to the panel, bring the chosen note into the middle of the screen: that is how the
  // writer sees which one it was.
  useEffect(() => {
    if (!shown) return;
    const frame = requestAnimationFrame(() =>
      panel.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
    );
    return () => cancelAnimationFrame(frame);
  }, [shown]);

  useEffect(() => {
    setKeepChoice(null);
  }, [pieceId, found.keptOut]);
  const keptOut = keepChoice ?? found.keptOut;
  const changeKeepOut = async () => {
    if (!pieceId) return;
    setKeepChoice(!keptOut);
    try {
      await pieces.setInMemory(pieceId, keptOut);
      found.retry();
    } catch {
      setKeepChoice(null);
    }
  };

  const seen = (note: RelatedNote) => dismissals.state[note.id] !== "gone";
  const alive = (note: RelatedNote) => !dismissals.state[note.id];
  const sections = [
    { key: "related", title: "Related", tint: true, notes: found.related.filter(seen), limit: showAll ? Infinity : RELATED_SHOWN },
    { key: "forgotten", title: "Forgotten", tint: false, notes: found.forgotten.filter(seen), limit: Infinity },
    { key: "loose", title: "Loose lines", tint: false, notes: found.loose.filter(seen), limit: Infinity }
  ].filter((section) => section.notes.length > 0);

  const note = (n: RelatedNote) => (
    <div key={n.id}>
      {alive(n) ? (
        <RelatedNoteView
          note={n}
          label={noteLabel(n, seasonSet)}
          color={seasonColorVar(n.createdAt, timeZone, seasonSet)}
          selected={selected === n.id}
          dimmed={selected !== null && selected !== n.id}
          reading={reading.includes(n.id)}
          onSelect={() => setSelected((cur) => (cur === n.id ? null : n.id))}
          onOpenBeside={() => {
            // Desktop: the words move to the reading paper beside the page, so nothing here stays
            // chosen or faded. Phone: the reader is a screen of its own, and coming back the note
            // stays chosen (its dash, the others muted): that is how the writer sees what they just read.
            if (!phone) setSelected(null);
            onOpenBeside(n);
          }}
          onDismiss={() => {
            setSelected(null);
            dismissals.dismiss(n);
          }}
        />
      ) : (
        <p
          role="status"
          aria-live="polite"
          onMouseEnter={() => dismissals.pause(n.id)}
          onMouseLeave={() => dismissals.resume(n.id)}
          onFocus={() => dismissals.pause(n.id)}
          onBlur={() => dismissals.resume(n.id)}
          className="m-0 py-2 text-[13px] leading-5 text-ink-muted"
        >
          Won’t show this here again.{" "}
          <button
            type="button"
            ref={(el) => el?.focus({ preventScroll: true })}
            onClick={() => dismissals.restore(n)}
            className={linkClass}
          >
            Undo
          </button>
        </p>
      )}
    </div>
  );

  const bar = (title: string, count: number, tint: boolean, key: string, first: boolean): ReactNode => {
    const open = !folded[key];
    return (
      <h3 className="m-0 font-normal">
        <button
          type="button"
          onClick={() => setFolded((f) => ({ ...f, [key]: open }))}
          aria-expanded={open}
          aria-label={`${title}, ${count} ${count === 1 ? "note" : "notes"}`}
          className={`flex min-h-11 w-full cursor-pointer items-center justify-between border-0 px-6 text-left text-[13px] font-medium text-ink transition-colors duration-150 hover:bg-row-hover motion-reduce:transition-none ${first ? "" : "border-t border-line"} bg-transparent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent`}
        >
          <span className="flex items-center">
            <span aria-hidden="true" className={`mr-2.5 h-1.5 w-1.5 rounded-full ${tint ? "bg-accent" : "bg-ink-muted opacity-55"}`} />
            {title}
            <span className="ml-1.5 font-normal text-ink-muted">{count}</span>
          </span>
          <span className="text-ink-muted">
            <ChevronIcon size={15} up={open} />
          </span>
        </button>
      </h3>
    );
  };

  const showTabs = Boolean(pieceId && exists && onTabChange && !touring);
  const activeTab = showTabs ? tab : "echoes";

  // Also true on a new page that is not saved yet (nothing asked, nothing loading): never a bare panel.
  const empty = !keptOut && !found.loading && !found.failed && sections.length === 0;

  return (
    <aside
      ref={panel}
      aria-labelledby="echoes-heading"
      data-tour="panel"
      onKeyDown={(e) => {
        if (e.key === "Escape" && selected) {
          e.stopPropagation();
          setSelected(null);
        }
      }}
      className={`box-border flex h-full shrink-0 flex-col overflow-y-auto bg-sheet ${
        phone
          ? "w-[var(--phone-sheet-width)] border-l border-line"
          : fullHeight
            ? "w-[var(--sheet-width)] border-l border-line"
            : "w-[var(--sheet-width)] rounded-l-panel border border-r-0 border-line"
      }`}
    >
      <div className={`flex shrink-0 items-center justify-between border-b border-line pr-3 pl-6 ${phone ? "h-[52px]" : "h-14"}`}>
        {showTabs ? (
          <>
            <h2 id="echoes-heading" className="sr-only">
              {activeTab === "history" ? "History" : "Echoes"}
            </h2>
            <div role="tablist" aria-label="Panel view" className="flex h-full items-stretch gap-5">
              {(["echoes", "history"] as const).map((item) => {
                const on = activeTab === item;
                return (
                  <button
                    key={item}
                    id={`panel-tab-${item}`}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    aria-controls="panel-tabpanel"
                    tabIndex={on ? 0 : -1}
                    onClick={() => onTabChange?.(item)}
                    onKeyDown={(e) => {
                      let next: "echoes" | "history" | null = null;
                      if (e.key === "ArrowLeft" || e.key === "ArrowRight") next = item === "echoes" ? "history" : "echoes";
                      else if (e.key === "Home") next = "echoes";
                      else if (e.key === "End") next = "history";
                      if (!next) return;
                      e.preventDefault();
                      onTabChange?.(next);
                      e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#panel-tab-${next}`)?.focus();
                    }}
                    className={`flex cursor-pointer items-center border-0 border-b-2 bg-transparent p-0 font-display text-[16px] leading-[22px] font-medium transition-colors duration-150 motion-reduce:transition-none ${
                      on ? "border-ink text-ink" : "border-transparent text-ink-muted hover:text-ink"
                    } ${focus}`}
                  >
                    {item === "echoes" ? "Echoes" : "History"}
                  </button>
                );
              })}
            </div>
          </>
        ) : (
          <h2 id="echoes-heading" className="m-0 font-display text-[17px] leading-[22px] font-medium text-ink">
            Echoes
          </h2>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close panel"
          className={`touch-44 flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink transition-colors duration-150 hover:bg-row-hover motion-reduce:transition-none ${focus}`}
        >
          <CloseIcon />
        </button>
      </div>
      <div
        role={showTabs ? "tabpanel" : undefined}
        id={showTabs ? "panel-tabpanel" : undefined}
        aria-labelledby={showTabs ? `panel-tab-${activeTab}` : undefined}
        className="flex min-h-0 grow flex-col"
      >
      {activeTab === "history" && pieceId ? (
        <>
          <FadeScroll className="grow">
            <PieceHistory
              pieceId={pieceId}
              exists={exists}
              shown={shown}
              saveTick={saveTick}
              pieceBridge={pieceBridge}
              onQuietNote={(text) => onQuietNote?.(text)}
              onRestored={phone ? onClose : undefined}
            />
          </FadeScroll>
          <MenuFoot className="px-5 py-3">
            <p className="m-0 text-[12px] leading-4 text-ink-muted">
              Tap a change to bring back one part, or the clock icon for a whole version.
            </p>
          </MenuFoot>
        </>
      ) : (
        <>
          <FadeScroll className={touring ? "min-h-16 grow" : "grow"}>
            {keptOut && <p className="m-0 px-6 py-5 leading-[1.5] text-ink-muted">{KEPT_OUT_BODY}</p>}
            {!keptOut && found.ready && found.usingWords && !found.failed && (
              <p role="status" aria-live="polite" className="m-0 border-b border-line px-6 py-3 text-[12.5px] leading-[1.45] text-ink-muted">
                Matching by shared words for now. If this stays like this, tell us through Help improve Ink in Profile.
              </p>
            )}
            {!keptOut && found.loading && <EchoesSkeleton />}
            {!keptOut && found.failed && (
              <p className="m-0 px-6 py-5 leading-[1.5] text-ink-muted">
                Couldn’t load echoes right now.{" "}
                <button type="button" onClick={found.retry} className={linkClass}>
                  Try again
                </button>
              </p>
            )}
            {empty && (
              <p className="m-0 px-6 py-5 leading-[1.5] text-ink-muted">
                {found.looked ? "Nothing close to this yet." : "Nothing yet. Once you have written a few lines, related writing appears here."}
              </p>
            )}
            {(keptOut ? [] : sections).map((section, index) => {
              const visible = section.notes.filter(alive).length;
              const shown = section.notes.slice(0, section.limit);
              const more = section.notes.length - shown.length;
              return (
                <section key={section.key} aria-label={section.title}>
                  {bar(section.title, visible, section.tint, section.key, index === 0)}
                  {!folded[section.key] && (
                    <div className="flex flex-col gap-3 px-6 pt-2 pb-5">
                      {shown.map(note)}
                      {more > 0 && (
                        <div className="pt-1">
                          <button type="button" onClick={() => setShowAll(true)} className={linkClass}>
                            Show {more} more
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
            {touring && !exists && (
              <p className="m-0 border-t border-line px-6 py-4 text-[13px] text-ink-muted">
                After you save a piece, turn off “{MEMORY_LABEL}” here to keep it out of Echoes and meaning search.
              </p>
            )}
          </FadeScroll>
          {pieceId && (found.known || keptOut || found.onServer) && (
            <MenuFoot className="px-3 pb-3 pt-2">
              {phone && dates && <p className="m-0 px-3 pb-2 pt-1 text-[12px] leading-4 text-ink-muted">{dates}</p>}
              {/* Settings first (switches, each with one line of what it does), then any actions, and
                  Delete last, set apart. A new option is another row in the right group. */}
              {(found.known || keptOut) && (
                <MenuRow tall tone="muted" role="switch" aria-checked={!keptOut} onClick={() => void changeKeepOut()} trailing={<MenuSwitch on={!keptOut} />}>
                  <span className="block text-ink">{MEMORY_LABEL}</span>
                  <span aria-live="polite" className="block text-[12px] leading-4 text-ink-muted">{memoryHint(keptOut)}</span>
                </MenuRow>
              )}
              {found.onServer && (
                <>
                  {(found.known || keptOut) && <MenuDivider />}
                  <DeletePiece pieceId={pieceId} userId={userId} onDeleted={onDeleted} />
                </>
              )}
            </MenuFoot>
          )}
        </>
      )}
      </div>
    </aside>
  );
}
