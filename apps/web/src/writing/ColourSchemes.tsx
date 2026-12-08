import { useLayoutEffect, useRef, useState } from "react";
import { SCHEMES, systemScheme, useScheme, type Scheme, type SchemeChoice } from "../lib/theme";
import { useMediaQuery } from "../lib/useMediaQuery";
import { AppMiniature } from "../ui/AppMiniature";
import { MenuSwitch } from "../ui/MenuRow";
import { RadioMark } from "../ui/RadioMark";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

// How Ink is coloured on this device: a card for each scheme, each a small page in its own colours.
// Choosing a card colours the whole app, says it is saved, and offers a quiet Undo that stays until
// the next change or until the writer leaves. Remembered here, not on the account.
export function ColourSchemes() {
  const [choice, setChoice] = useScheme();
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  const shown: Scheme = choice === "system" ? systemScheme(prefersDark) : choice;
  const [undo, setUndo] = useState<SchemeChoice | null>(null);
  const [remembered, setRemembered] = useState(true);
  const group = useRef<HTMLFieldSetElement>(null);
  const restoreFocus = useRef(false);
  const [announcement, setAnnouncement] = useState("");

  const change = (next: SchemeChoice) => {
    if (next === choice) return;
    setUndo(choice);
    const saved = setChoice(next);
    setRemembered(saved);
    setAnnouncement(saved ? "Colours applied and saved on this device." : "Colours applied for this visit.");
  };

  const undoChange = () => {
    if (undo === null) return;
    const saved = setChoice(undo);
    setAnnouncement(saved ? "Previous colours restored." : "Previous colours restored for this visit.");
    restoreFocus.current = true;
    setUndo(null);
  };
  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    const selector = choice === "system" ? "[role=switch]" : "input[name=colours]:checked";
    group.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [choice]);

  return (
    <fieldset ref={group} className="m-0 min-w-0 border-0 p-0" aria-describedby="colours-help">
      <legend className="p-0">
        <h2 className="m-0 text-[16px] leading-[22px] font-semibold">Colours</h2>
      </legend>
      <p id="colours-help" className="mt-2 mb-0 text-ink-muted">Your colours are saved on this device.</p>
      <div className="mt-3 grid grid-cols-3 gap-2.5 wide:gap-3">
        {SCHEMES.map((s) => (
          <SchemeCard
            key={s.value}
            value={s.value}
            label={s.label}
            checked={choice === s.value}
            following={choice === "system" && shown === s.value}
            onChoose={() => change(s.value)}
          />
        ))}
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={choice === "system"}
        onClick={() => change(choice === "system" ? shown : "system")}
        className={`-mx-3 mt-3 flex min-h-12 w-[calc(100%+1.5rem)] cursor-pointer items-center justify-between gap-4 rounded-md border-0 bg-transparent px-3 py-2.5 text-left transition-colors duration-150 hover:bg-row-hover motion-reduce:transition-none ${focusRing}`}
      >
        <span className="font-medium">Follow my device</span>
        <span className="flex items-center gap-3">
          <span aria-hidden className="text-[13px] leading-5 text-ink-muted">
            {choice === "system" ? `On · ${SCHEMES.find((s) => s.value === shown)?.label ?? shown}` : "Off"}
          </span>
          <MenuSwitch on={choice === "system"} />
        </span>
      </button>

      <div className="sr-only" role="status">{announcement}</div>
      <div className={`flex items-center gap-2 text-[13px] leading-[18px] text-ink-muted ${undo !== null ? "mt-2" : ""}`}>
        {undo !== null && (
          <>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
              <circle cx="12" cy="12" r="9" />
              <path d="M8 12.5l2.7 2.7L16 9.8" />
            </svg>
            <span>{remembered ? "Applied to the whole app and saved on this device." : "Applied for this visit. This device can’t remember the choice."}</span>
            <button type="button" onClick={undoChange} className={`min-h-11 min-w-11 shrink-0 cursor-pointer border-0 bg-transparent px-2 py-0 text-ink underline transition-colors duration-150 hover:text-ink/70 motion-reduce:transition-none ${focusRing}`}>
              Undo
            </button>
          </>
        )}
      </div>
    </fieldset>
  );
}

// One scheme as a miniature of the app in its own colours (the inner box carries data-scheme), with
// the name and a radio mark under it in the app's colours. One layout for every width: the three
// cards share the row, so the miniature is about 100px wide on a phone and larger on a desktop.
function SchemeCard({ value, label, checked, following, onChoose }: { value: Scheme; label: string; checked: boolean; following: boolean; onChoose: () => void }) {
  return (
    <label className="relative block cursor-pointer">
      <input type="radio" name="colours" value={value} checked={checked} onChange={onChoose} className="peer sr-only top-1/2 left-1/2" />
      <span
        className={`block h-full overflow-hidden rounded-xl border-[1.5px] bg-surface transition-colors duration-150 hover:border-ink motion-reduce:transition-none ${following ? "border-dashed border-accent" : "border-ink-subtle"} peer-checked:border-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent`}
      >
        <AppMiniature scheme={value} />
        <span className="flex flex-wrap items-center justify-between gap-x-1 gap-y-2 border-t border-line px-2 py-2.5">
          <span className={`min-w-0 text-[13px] leading-[1.4] [overflow-wrap:anywhere] ${checked || following ? "font-medium" : "text-ink-muted"}`}>
            {label}
            {following && <span className="sr-only"> (currently showing from your device)</span>}
          </span>
          {following ? (
            <span aria-hidden className="text-[11px] leading-4 text-ink-muted">In use</span>
          ) : (
            <RadioMark checked={checked} />
          )}
        </span>
      </span>
    </label>
  );
}
