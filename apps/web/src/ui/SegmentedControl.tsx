const focus = "focus-ring";

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
};

type Props<T extends string> = {
  /** Accessible group name announced for the control. */
  label: string;
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void;
  className?: string;
};

// Sliding segmented control with equal-width options and a GPU-composited pill indicator.
// Works for two or more options using Ink's runtime tokens and respects reduced motion.
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  className = ""
}: Props<T>) {
  const count = options.length;
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value));

  return (
    <div
      role="group"
      aria-label={label}
      style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      className={`relative inline-grid shrink-0 items-center rounded-full border border-line bg-surface-hover p-0.5 ${className}`}
    >
      {count > 0 && (
        <span
          aria-hidden="true"
          style={{
            width: `calc((100% - 4px) / ${count})`,
            transform: `translateX(${activeIndex * 100}%)`
          }}
          className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 rounded-full bg-surface shadow-[var(--shadow-control)] transition-transform duration-200 ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none"
        />
      )}
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => {
              if (!active) onChange(option.value);
            }}
            className={`relative z-10 min-h-7 cursor-pointer rounded-full border-0 bg-transparent px-3 py-0.5 text-center text-[12.5px] font-medium whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none ${
              active ? "text-ink" : "text-ink-muted hover:text-ink"
            } ${focus}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
