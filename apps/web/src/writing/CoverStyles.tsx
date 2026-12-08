import { useState, type ReactNode } from "react";
import { saveCoverStyle } from "../lib/account";
import { COVER_STYLES, DEFAULT_COVER_STYLE, type CoverStyle } from "../lib/coverStyle";
import { AppMiniature } from "../ui/AppMiniature";
import { RadioMark } from "../ui/RadioMark";

const HINTS: Record<CoverStyle, string> = {
  crisp: "Full width across the paper, clean edge.",
  mounted: "Set inside the writing column with rounded corners.",
  deckled: "Full width with a hand-torn paper edge.",
  curve: "Full width with a shallow curved edge.",
  vignette: "Clean bottom edge with a soft shade at the top."
};

/**
 * How piece covers appear by default across the writer's account:
 * Crisp, Mounted, Deckled, Curve, or Top vignette.
 */
export function CoverStyles({
  initial,
  save,
  status
}: {
  initial: CoverStyle;
  save: (value: CoverStyle, onFailure?: (confirmed: CoverStyle) => void) => void;
  status: ReactNode;
}) {
  const [choice, setChoice] = useState<CoverStyle>(initial);

  const pick = (next: CoverStyle) => {
    if (next === choice) return;
    setChoice(next);
    save(next, (confirmed) => setChoice(confirmed));
  };

  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby="cover-style-help">
      <legend className="p-0">
        <h2 className="m-0 text-[16px] leading-[22px] font-semibold">Cover style</h2>
      </legend>
      <p id="cover-style-help" className="mt-2 mb-0 max-w-[440px] text-ink-muted">
        How a cover banner sits at the top of a piece. This choice follows your account.
      </p>
      <div className="mt-3 flex flex-col gap-1.5">
        {COVER_STYLES.map((s) => {
          const checked = choice === s.value;
          return (
            <label
              key={s.value}
              className={`relative -mx-3 flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-3 transition-colors duration-150 hover:bg-row-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent motion-reduce:transition-none wide:gap-4 ${
                checked ? "bg-surface-hover" : ""
              }`}
            >
              <span className="flex min-w-0 items-start gap-3">
                <input
                  type="radio"
                  name="cover-style"
                  value={s.value}
                  checked={checked}
                  onChange={() => pick(s.value)}
                  className="peer sr-only top-1/2 left-3"
                />
                <span className="mt-[3px]">
                  <RadioMark checked={checked} />
                </span>
                <span className="min-w-0">
                  <span className="block font-medium text-ink">
                    {s.label}
                    {s.value === DEFAULT_COVER_STYLE && <span className="ml-1.5 font-normal text-ink-muted">(default)</span>}
                  </span>
                  <span className="block text-[13px] leading-[18px] text-ink-muted">{HINTS[s.value]}</span>
                </span>
              </span>
              <span className="w-24 shrink-0 overflow-hidden rounded-md border border-line">
                <AppMiniature coverStyle={s.value} focus="cover" />
              </span>
            </label>
          );
        })}
      </div>
      {status}
    </fieldset>
  );
}

export { saveCoverStyle };
