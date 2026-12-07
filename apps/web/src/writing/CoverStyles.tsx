import { useState, type CSSProperties, type ReactNode } from "react";
import { saveCoverStyle } from "../lib/account";
import { COVER_STYLES, CURVE_MASK, DECKLED_MASK, DEFAULT_COVER_STYLE, type CoverStyle } from "../lib/coverStyle";

const HINTS: Record<CoverStyle, string> = {
  crisp: "Full width across the paper, clean edge.",
  mounted: "Set inside the writing column with rounded corners.",
  deckled: "Full width with a hand-torn paper edge.",
  curve: "Full width with a shallow curved edge.",
  vignette: "Clean bottom edge with a soft shade at the top."
};

function previewMask(style: CoverStyle): CSSProperties | undefined {
  if (style === "curve") {
    return { WebkitMaskImage: CURVE_MASK, maskImage: CURVE_MASK, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" };
  }
  if (style === "deckled") {
    return { WebkitMaskImage: DECKLED_MASK, maskImage: DECKLED_MASK, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" };
  }
  return undefined;
}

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
        <h2 className="m-0 text-[16px] leading-[22px] font-semibold">Covers</h2>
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
              className={`-mx-3 flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-3 transition-colors duration-150 hover:bg-row-hover focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent motion-reduce:transition-none wide:gap-4 ${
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
                  className="mt-[3px] h-4 w-4 shrink-0 accent-ink"
                />
                <span className="min-w-0">
                  <span className="block font-medium text-ink">
                    {s.label}
                    {s.value === DEFAULT_COVER_STYLE && <span className="ml-1.5 font-normal text-ink-muted">(default)</span>}
                  </span>
                  <span className="block text-[13px] leading-[18px] text-ink-muted">{HINTS[s.value]}</span>
                </span>
              </span>
              <CoverThumbnail style={s.value} />
            </label>
          );
        })}
      </div>
      {status}
    </fieldset>
  );
}

export { saveCoverStyle };

function CoverThumbnail({ style }: { style: CoverStyle }) {
  return (
    <span aria-hidden className="flex h-11 w-16 shrink-0 flex-col overflow-hidden rounded-md border border-line bg-surface">
      <span className={style === "mounted" ? "px-1.5 pt-1.5" : ""}>
        <span
          style={previewMask(style)}
          className={`relative block w-full overflow-hidden bg-ground ${style === "mounted" ? "h-[18px] rounded-[3px]" : "h-[22px]"}`}
        >
          <img src="/seasons/monsoon.webp" alt="" className="block h-full w-full object-cover object-center" />
          {style === "vignette" && <span className="absolute inset-x-0 top-0 h-2.5 bg-gradient-to-b from-black/45 to-transparent" />}
        </span>
      </span>
      <span className="flex flex-col gap-[3px] px-1.5 pt-1.5">
        <span className="block h-[2.5px] w-[58%] rounded-sm bg-ink/55" />
        <span className="block h-[2px] w-[82%] rounded-sm bg-ink/20" />
      </span>
    </span>
  );
}
