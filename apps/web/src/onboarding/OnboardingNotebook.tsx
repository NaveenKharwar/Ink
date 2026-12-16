import { useEffect, useRef, useState } from "react";
import { PEN_NAME_MAX } from "../lib/account";
import { SCHEMES, type Scheme } from "../lib/theme";
import { useArtworkPause } from "../lib/useArtworkPause";
import { useMediaQuery } from "../lib/useMediaQuery";
import { AppMiniature } from "../ui/AppMiniature";
import { Button } from "../ui/Button";
import { Loader } from "../ui/Loader";
import { RadioMark } from "../ui/RadioMark";
import { ConnectionsMark } from "../writing/ConnectionsMark";
import { Signature } from "../writing/Signature";
import { AsciiSkyHeader } from "./AsciiSkyHeader";
import type { OnboardingStep } from "./onboardingState";
import { HorizonTrilogyPlate, PixelPrintPlate } from "./PixelPrintPlate";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Miniature of the top-right corner of the writing page: the Echoes button in the TopBar
 * while the panel rests closed. It is a picture, so it takes no focus and has no action.
 */
function PageCornerMiniature({ hovered }: { hovered: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="relative h-[78px] w-[112px] shrink-0 overflow-hidden rounded-[8px] border border-line bg-ground pt-2 pl-2.5 wide:h-[88px] wide:w-[128px] wide:pt-2.5 wide:pl-3"
    >
      <div className="flex h-full w-full flex-col rounded-tl-[6px] border-t border-l border-line bg-surface">
        <div className="flex items-center justify-between border-b border-line/70 px-2.5 py-1.5">
          <div className="flex items-center gap-1.5">
            <span className="block h-[2.5px] w-4 rounded-full bg-ink/22" />
            <span className="h-[3px] w-[3px] rounded-full bg-ink/25" />
          </div>
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-[6px] border transition-colors duration-200 motion-reduce:transition-none ${
              hovered ? "border-accent/35 bg-accent/[0.07]" : "border-accent/18 bg-transparent"
            }`}
          >
            <ConnectionsMark state={hovered ? "hover" : "rest"} hovered={hovered} size={17} />
          </span>
        </div>
        <div className="flex flex-col gap-[5px] px-3 pt-2.5">
          <span className="block h-[3.5px] w-[62%] rounded-full bg-ink/65" />
          <span className="block h-[2px] w-[88%] rounded-full bg-ink/22" />
          <span className="block h-[2px] w-[74%] rounded-full bg-ink/22" />
        </div>
      </div>
    </div>
  );
}

const SCHEME_META: Record<Scheme, { note: string; alt: string }> = {
  paper: {
    note: "Stone and cotton",
    alt: "Pixel-halftone horizon print in morning stone and mineral-blue light with forest-ink wind contours sweeping past a lone figure"
  },
  night: {
    note: "Espresso and moss",
    alt: "Pixel-halftone horizon print at night with a cobalt starlight sky, crescent moon, espresso ground, and quiet silver-moss ripples"
  },
  saffron: {
    note: "Warm gold and rust",
    alt: "Pixel-halftone horizon print at golden hour with twilight cobalt melting into saffron sunset and burnt-rust ripples across the hill"
  }
};

const STEP_LABELS: Record<OnboardingStep, string> = {
  0: "Welcome",
  1: "Personalization",
  2: "Rediscovery"
};

type Props = {
  step: OnboardingStep;
  onStepChange: (step: OnboardingStep) => void;
  penName: string;
  onPenNameChange: (value: string) => void;
  scheme: Scheme;
  onSchemeChange: (scheme: Scheme) => void;
  onComplete: () => void;
  onSkipToWriting: () => void;
  submitting: boolean;
  error: string | null;
};

export function OnboardingNotebook({
  step,
  onStepChange,
  penName,
  onPenNameChange,
  scheme,
  onSchemeChange,
  onComplete,
  onSkipToWriting,
  submitting,
  error
}: Props) {
  const [penPulseTick, setPenPulseTick] = useState(0);
  const [artPaused, toggleArtworkPause] = useArtworkPause();
  const [cornerHovered, setCornerHovered] = useState(false);
  const [plateHasRoom, setPlateHasRoom] = useState(true);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [signedName, setSignedName] = useState(() => penName.trim());
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const trimmed = penName.trim();
    if (!trimmed) {
      setSignedName("");
      return;
    }
    const t = setTimeout(() => {
      setSignedName(trimmed);
      setPenPulseTick((n) => n + 1);
    }, 220);
    return () => clearTimeout(t);
  }, [penName]);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [step]);

  const goBack = () => {
    if (!submitting && step > 0) onStepChange((step - 1) as OnboardingStep);
  };

  const goNext = () => {
    if (submitting) return;
    if (step < 2) onStepChange((step + 1) as OnboardingStep);
    else onComplete();
  };

  return (
    <div
      data-scheme={scheme}
      className="ink-notebook ink-stage-enter relative flex min-h-dvh flex-col bg-surface text-ink wide:bg-ground"
    >
      {/* Typographic halftone adaptation of Ink's login rooftop cat & sunset sky */}
      <AsciiSkyHeader scheme={scheme} />

      {/* Top quiet folio bar */}
      <header className="relative z-10 mx-auto flex w-full max-w-[680px] shrink-0 items-center justify-between gap-2 px-6 pt-[min(clamp(56px,13.5vw,104px),10.5dvh)] pb-2.5 wide:max-w-[1040px] wide:px-8 wide:pt-[min(clamp(112px,13vw,148px),17.5dvh)] wide:pb-3">
        <div className="flex min-w-0 items-center gap-2.5 wide:gap-4">
          <span className="shrink-0 font-display text-[22px] leading-none tracking-[-0.02em] text-ink">Ink</span>
          <span className="h-3.5 w-px shrink-0 bg-line-strong" aria-hidden="true" />
          <nav aria-label="Notebook opening steps" className="flex items-center gap-1.5 wide:gap-2">
            {([0, 1, 2] as const).map((index) => {
              const current = index === step;
              const visited = index < step;
              return (
                <button
                  key={index}
                  type="button"
                  disabled={submitting}
                  onClick={() => onStepChange(index)}
                  aria-current={current ? "step" : undefined}
                  aria-label={`Step ${index + 1} of 3: ${STEP_LABELS[index]}`}
                  className={`touch-44 flex h-6 cursor-pointer items-center border-0 bg-transparent px-0.5 disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`}
                >
                  <span
                    className={`block h-[3px] rounded-full transition-all duration-250 motion-reduce:transition-none ${
                      current
                        ? "w-5 bg-accent wide:w-7"
                        : visited
                          ? "w-3 bg-ink-muted/60 hover:bg-ink wide:w-3.5"
                          : "w-3 bg-line-strong hover:bg-ink-muted wide:w-3.5"
                    }`}
                  />
                </button>
              );
            })}
            <span className="ml-0.5 shrink-0 whitespace-nowrap text-[12.5px] text-ink-muted tabular-nums wide:ml-1">
              {step + 1} / 3
            </span>
          </nav>
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={onSkipToWriting}
          className={`touch-44 shrink-0 cursor-pointer whitespace-nowrap rounded-md border-0 bg-transparent px-2 py-1.5 text-[13.5px] text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none wide:px-2.5 ${focusRing}`}
        >
          Skip to writing
        </button>
      </header>

      {/* Open Notebook Spread */}
      <main className="relative z-10 mx-auto flex w-full max-w-[680px] grow flex-col px-0 pb-[clamp(0px,calc((100vw-680px)*1),32px)] wide:max-w-[1040px] wide:items-center wide:justify-center wide:px-8 wide:pb-6">
        <section
          aria-label={STEP_LABELS[step]}
          className="ink-notebook-spread mx-auto flex w-full grow flex-col overflow-hidden rounded-[clamp(0px,calc((100vw-680px)*1),14px)] border-x-0 border-y border-line wide:grid wide:min-h-[580px] wide:grow-0 wide:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] wide:rounded-[14px] wide:border wide:shadow-[0_18px_48px_rgba(24,22,18,0.06)]"
        >
          {/* Left narrative leaf */}
          <div className="mx-auto flex w-full max-w-[540px] grow shrink-0 flex-col justify-between px-6 py-5 wide:mx-0 wide:max-w-none wide:px-11 wide:py-10">
            <div key={`leaf-${step}`} className="ink-step-enter">
              {step === 0 && (
                <>
                  <h1
                    ref={headingRef}
                    tabIndex={-1}
                    className={`m-0 w-fit rounded-sm font-display text-[28px] leading-[1.18] font-normal tracking-[-0.02em] text-ink [text-wrap:balance] wide:text-[38px] wide:leading-[1.18] ${focusRing}`}
                  >
                    A quiet notebook, only for you.
                  </h1>
                  <p className="ink-notebook-body mt-3 mb-0 max-w-[36ch] text-[15.5px] leading-[1.6] text-ink-muted [text-wrap:pretty] wide:mt-4 wide:max-w-[42ch] wide:leading-[1.65]">
                    Private by default. For poems, stories, and half-finished lines.
                  </p>

                  <div className="mt-7 wide:mt-9">
                    <div className="flex items-baseline justify-between gap-2">
                      <label htmlFor="notebook-pen-name" className="text-[14px] font-medium text-ink">
                        Name or pen name
                      </label>
                      <span className="text-[13px] text-ink-muted">Optional</span>
                    </div>
                    <input
                      id="notebook-pen-name"
                      type="text"
                      autoComplete="nickname"
                      maxLength={PEN_NAME_MAX}
                      placeholder="Mira, मीरा"
                      value={penName}
                      disabled={submitting}
                      onChange={(e) => onPenNameChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          goNext();
                        }
                      }}
                      className="ink-signature-input mt-1.5 box-border h-11 w-full bg-transparent px-0 font-serif text-[20px] leading-[1.3] text-ink placeholder:font-sans placeholder:text-[15.5px] wide:h-12 wide:text-[21px]"
                    />
                    <p className="mt-2 mb-0 text-[13px] leading-[19px] text-ink-muted wide:mt-2.5">
                      Only you see this. Change anytime in Profile.
                    </p>

                    {signedName && (
                      <div className="mt-3.5 min-h-[34px] wide:mt-5 wide:min-h-[44px]" aria-live="polite">
                        <Signature name={signedName} align="left" size={24} />
                      </div>
                    )}
                  </div>
                </>
              )}

              {step === 1 && (
                <>
                  <h1
                    ref={headingRef}
                    tabIndex={-1}
                    className={`m-0 w-fit rounded-sm font-display text-[28px] leading-[1.18] font-normal tracking-[-0.02em] text-ink [text-wrap:balance] wide:text-[38px] wide:leading-[1.18] ${focusRing}`}
                  >
                    Choose how your page feels.
                  </h1>
                  <p className="ink-notebook-body mt-3 mb-0 max-w-[36ch] text-[15.5px] leading-[1.6] text-ink-muted [text-wrap:pretty] wide:mt-4 wide:max-w-[42ch] wide:leading-[1.65]">
                    Pick a light for your page.
                  </p>

                  <fieldset className="m-0 mt-4 min-w-0 border-0 p-0 wide:mt-8">
                    <legend className="sr-only">Colour scheme</legend>
                    <div className="flex flex-col gap-1.5">
                      {SCHEMES.map((item) => {
                        const checked = scheme === item.value;
                        const meta = SCHEME_META[item.value];
                        return (
                          <label
                            key={item.value}
                            className={`relative -mx-3 flex min-h-[48px] cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-1.5 transition-colors duration-150 hover:bg-row-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent motion-reduce:transition-none wide:min-h-14 wide:gap-4 wide:py-3 ${
                              checked ? "bg-surface-hover" : ""
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-3">
                              <input
                                type="radio"
                                name="onboarding-scheme"
                                value={item.value}
                                checked={checked}
                                disabled={submitting}
                                onClick={() => { if (checked) onSchemeChange(item.value); }}
                                onChange={() => onSchemeChange(item.value)}
                                className="peer sr-only top-1/2 left-3"
                              />
                              <RadioMark checked={checked} />
                              <span className="min-w-0">
                                <span className="block text-[15px] leading-[21px] font-medium text-ink">{item.label}</span>
                                <span className="block text-[13px] leading-[18px] text-ink-muted">{meta.note}</span>
                              </span>
                            </span>
                            <span className="w-[72px] shrink-0 overflow-hidden rounded-md border border-line wide:w-24">
                              <AppMiniature scheme={item.value} />
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                </>
              )}

              {step === 2 && (
                <>
                  <h1
                    ref={headingRef}
                    tabIndex={-1}
                    className={`m-0 w-fit rounded-sm font-display text-[28px] leading-[1.18] font-normal tracking-[-0.02em] text-ink [text-wrap:balance] wide:text-[38px] wide:leading-[1.18] ${focusRing}`}
                  >
                    Write. Remember. Rediscover.
                  </h1>
                  <p className="ink-notebook-body mt-3 mb-0 max-w-[38ch] text-[15.5px] leading-[1.6] text-ink-muted [text-wrap:pretty] wide:mt-4 wide:max-w-[42ch] wide:leading-[1.65]">
                    Write today and let pieces rest. Seasons later, Ink pairs a new line with older work you forgot.
                  </p>

                  <div
                    onMouseEnter={() => setCornerHovered(true)}
                    onMouseLeave={() => setCornerHovered(false)}
                    className="mt-7 flex items-center justify-between gap-4 wide:mt-10 wide:gap-6"
                  >
                    <div className="min-w-0">
                      <h2 className="m-0 font-display text-[20px] leading-[1.25] font-normal text-ink">
                        Echoes
                      </h2>
                      <p className="ink-notebook-body mt-2 mb-0 max-w-[30ch] text-[14.5px] leading-[1.58] text-ink-muted [text-wrap:pretty] wide:text-[15px] wide:leading-[1.62]">
                        Stays closed while you write. Surfaces quietly once your archive holds a real thread.
                      </p>
                    </div>
                    <PageCornerMiniature hovered={cornerHovered} />
                  </div>
                </>
              )}
            </div>

            <div>
              <div aria-live="polite">
                {error && (
                  <p className="mt-4 mb-0 flex items-start gap-2 text-[13px] leading-[19px] text-ink">
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      className="mt-0.5 shrink-0"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7.5v5.5M12 16.5v.01" />
                    </svg>
                    <span>{error}</span>
                  </p>
                )}
              </div>

              {/* Step footer actions */}
              <div className="mt-4 flex items-center justify-between gap-4 border-t border-line pt-3.5 wide:mt-8 wide:pt-5">
                {step > 0 ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={goBack}
                    className={`touch-44 -ml-2 inline-flex cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2.5 py-2 text-[14px] text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none ${focusRing}`}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M15 6l-6 6 6 6" />
                    </svg>
                    <span>Back</span>
                  </button>
                ) : (
                  <span aria-hidden="true" />
                )}

                <Button
                  look="main"
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  onClick={goNext}
                  className="shrink-0 whitespace-nowrap px-6 text-[14.5px]"
                >
                  {submitting ? (
                    <>
                      <span className="sr-only">Open your first page</span>
                      <Loader size={16} label="Opening your first page" tone="current" />
                    </>
                  ) : step === 0 ? (
                    "Choose colours"
                  ) : step === 1 ? (
                    "Meet Echoes"
                  ) : (
                    "Open your first page"
                  )}
                </Button>
              </div>
            </div>
          </div>

          {/* Right leaf: unified full-bleed pixel-halftone print series across all 3 steps */}
          <aside
            aria-label={
              step === 0
                ? "Welcome illustration"
                : step === 1
                  ? "Room light preview"
                  : "Echoes horizon illustration"
            }
            className="ink-returning-plate relative h-[var(--notebook-art-height)] flex-none overflow-hidden wide:h-auto wide:border-l wide:border-line"
          >
            <div className="absolute inset-0">
              {step === 0 && (
                <div key="plate-step-0" className="ink-step-enter absolute inset-0">
                  <HorizonTrilogyPlate
                    chapter="welcome"
                    paused={artPaused}
                    pulseTick={penPulseTick}
                    onRoomChange={setPlateHasRoom}
                    alt="Pixel-halftone print of a deep cobalt sky, warm burnt-sienna horizon rim, solitary figure on an untouched warm cream expanse, and one quiet cobalt ripple beginning"
                  />
                </div>
              )}

              {step === 1 && (
                <div key="plate-step-1" className="ink-step-enter absolute inset-0">
                  {(["paper", "night", "saffron"] as const).map((key) => {
                    const active = scheme === key;
                    const meta = SCHEME_META[key];
                    return (
                      <HorizonTrilogyPlate
                        key={key}
                        chapter={`scheme-${key}`}
                        alt={meta.alt}
                        active={active}
                        paused={artPaused}
                        onRoomChange={active ? setPlateHasRoom : undefined}
                        className="absolute inset-0"
                      />
                    );
                  })}
                </div>
              )}

              {step === 2 && (
                <div key="plate-step-2" className="ink-step-enter absolute inset-0">
                  <PixelPrintPlate
                    src="/onboarding/rediscovery-echo-print.webp"
                    alt="Pixel-halftone print on warm parchment showing a cobalt twilight sky, a distant figure on the horizon, and two overlapping concentric ink ripples"
                    tone="cobalt"
                    focal={[0.5, 0.36]}
                    paused={artPaused}
                    onRoomChange={setPlateHasRoom}
                  />
                </div>
              )}

              {/* Quiet pause/resume control for continuous artwork motion */}
              {plateHasRoom && !reducedMotion && (
                <button
                  type="button"
                  onClick={toggleArtworkPause}
                  aria-pressed={artPaused}
                  aria-label={artPaused ? "Resume artwork animation" : "Pause artwork animation"}
                  title={artPaused ? "Resume artwork animation" : "Pause artwork animation"}
                  className="touch-44 absolute top-3 right-3 z-10 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-[rgba(15,18,34,0.48)] text-white/95 backdrop-blur-xs transition-colors duration-150 hover:bg-[rgba(15,18,34,0.72)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  {artPaused ? (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M8 5.5v13l11-6.5-11-6.5z" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <rect x="6" y="5" width="4" height="14" rx="1" />
                      <rect x="14" y="5" width="4" height="14" rx="1" />
                    </svg>
                  )}
                </button>
              )}

              {/* Consistent whisper-subtle book-spine gutter shadow across all three spreads */}
              {plateHasRoom && (
                <div
                  aria-hidden="true"
                  className="ink-returning-spine pointer-events-none absolute inset-0"
                />
              )}
            </div>
          </aside>
        </section>
      </main>
    </div>
  );
}
