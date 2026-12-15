import { useEffect, useState } from "react";

const ROLLING_LINES = [
  "Write in whatever language your words come in.",
  "Ink remembers what you wrote last monsoon.",
  "It quietly finds the pieces that belong together.",
  "An old line can still answer a new one.",
  "No streaks, no scores. Just writing.",
  "Write a line, or a whole story.",
  "Machines can fold the laundry. The poems are yours."
];

const SHOW_MS = 4400;

// One sentence at a time in the corner of the sky: the current one rolls down and
// out while the next rolls in from above. Stops while the writer types or pauses the sky.
export function SkyRoller({ still }: { still: boolean }) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (still) return;
    const t = setInterval(() => setStep((n) => n + 1), SHOW_MS);
    return () => clearInterval(t);
  }, [still]);

  const current = ROLLING_LINES[step % ROLLING_LINES.length];
  const previous = step > 0 ? ROLLING_LINES[(step - 1) % ROLLING_LINES.length] : null;

  return (
    <>
      {/* Smooth dusk scrim rising from the lower edge so white serif lines stay crisp over sunlit wall and foliage. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[56%] bg-[linear-gradient(to_top,rgba(15,18,34,0.78)_0%,rgba(15,18,34,0.44)_44%,rgba(15,18,34,0.12)_76%,rgba(15,18,34,0)_100%)] wide:h-[42%]"
      />
      <div className="pointer-events-none absolute right-5 bottom-7 left-5 text-right font-display text-[15px] leading-[22px] text-white/95 wide:right-10 wide:bottom-9 wide:left-10 wide:text-[19px] wide:leading-[27px] [text-shadow:0_1px_14px_rgba(14,18,34,0.55)]">
        <ul className="sr-only">
          {ROLLING_LINES.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div
          aria-hidden="true"
          className="relative ml-auto h-[46px] max-w-[330px] overflow-hidden wide:h-[58px] wide:max-w-[440px]"
        >
          {previous && (
            <div
              key={`out-${step}`}
              className="sky-roll-out absolute inset-0 flex items-end justify-end [text-wrap:balance]"
            >
              {previous}
            </div>
          )}
          <div
            key={`in-${step}`}
            className={`absolute inset-0 flex items-end justify-end [text-wrap:balance] ${step > 0 ? "sky-roll-in" : ""}`}
          >
            {current}
          </div>
        </div>
      </div>
    </>
  );
}
