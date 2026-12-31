import type { RelatedNote } from "@ink/schemas";
import { CloseIcon, OpenBesideIcon } from "./icons";

type Props = {
  note: RelatedNote;
  label: string;
  /** The season's colour, for the short dash beside the chosen note. */
  color: string;
  selected: boolean;
  /** Something else is chosen: this one steps back. */
  dimmed: boolean;
  /** The piece is open in the reading paper beside the page: its words are there, so only its label stays here. */
  reading?: boolean;
  onSelect: () => void;
  onOpenBeside: () => void;
  onDismiss: () => void;
};

const focus = "focus-ring";

// One older piece, only its own words: a small label (season, title), the words, and, once it is
// chosen, its two actions. No box, no reason. The chosen note gets a short dash in its season's
// colour (the same dash as on the page, in the gutter so nothing shifts) and the others step back by taking the muted ink colour
// (never by opacity: faded text fell under 4.5:1).
export function RelatedNoteView({ note, label, color, selected, dimmed, reading = false, onSelect, onOpenBeside, onDismiss }: Props) {
  const labelId = `echo-label-${note.id}`;
  const bodyId = `echo-body-${note.id}`;
  if (reading) {
    // Its words are in the reading paper: never shown twice. One line in full ink with the season
    // dash (no open-beside icon: it is already open); choosing it brings that tab forward.
    return (
      <div className="relative -mx-3 rounded-md py-1 px-3 transition-colors duration-150 hover:bg-row-hover motion-reduce:transition-none">
        <span aria-hidden="true" className="absolute top-1/2 left-0 h-0.5 w-2 -translate-y-1/2 rounded-[1px]" style={{ background: color }} />
        <button
          type="button"
          onClick={onOpenBeside}
          aria-label={`Reading beside the page: ${label}`}
          className={`flex h-11 w-full cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-ink ${focus}`}
        >
          <span className="min-w-0 grow truncate text-[12px] leading-4 font-medium tracking-[0.08em] uppercase">{label}</span>
        </button>
      </div>
    );
  }
  return (
    <div className="group relative -mx-3 rounded-md px-3 py-2.5 transition-colors duration-150 hover:bg-row-hover motion-reduce:transition-none">
      {/* The dash sits in the gutter beside the words (the panel's side margin), so choosing a note
          moves nothing: the words stay where they were. */}
      <span
        aria-hidden="true"
        className={`absolute top-[17px] left-0 h-0.5 w-2 rounded-[1px] transition-opacity duration-[250ms] motion-reduce:transition-none ${selected ? "opacity-100" : "opacity-0"}`}
        style={{ background: color }}
      />
      <span id={labelId} className="mb-1.5 block truncate text-[12px] leading-4 font-medium tracking-[0.08em] text-ink-muted uppercase">
        {label}
      </span>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        aria-labelledby={`${labelId} ${bodyId}`}
        className={`w-full cursor-pointer border-0 bg-transparent p-0 text-left after:absolute after:inset-0 after:content-[''] ${focus}`}
      >
        <span
          id={bodyId}
          className={`line-clamp-4 block break-words font-serif text-[16px] leading-[25px] whitespace-pre-wrap transition-colors duration-[250ms] motion-reduce:transition-none ${
            dimmed ? "text-ink-muted group-hover:text-ink" : "text-ink"
          }`}
        >
          {note.lines.join("\n")}
        </span>
      </button>
      {selected && (
        <div className="relative z-10 mt-2 flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenBeside}
            className={`touch-44 inline-flex cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 py-1 text-[13px] font-medium text-accent transition-colors duration-150 hover:bg-surface-hover motion-reduce:transition-none ${focus}`}
          >
            <OpenBesideIcon size={15} />
            <span>Open beside</span>
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className={`touch-44 inline-flex cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-1.5 py-1 text-[13px] text-ink-muted transition-colors duration-150 hover:bg-surface-hover hover:text-ink motion-reduce:transition-none ${focus}`}
          >
            <CloseIcon size={13} />
            <span>Not related</span>
          </button>
        </div>
      )}
    </div>
  );
}
