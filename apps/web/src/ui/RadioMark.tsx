/**
 * Ink's one radio mark (16px circle, 1.5px stroke, accent fill with a 6px surface dot when chosen).
 * Pairs with an `sr-only` native `<input type="radio">` inside a `<label>`.
 */
export function RadioMark({ checked, following = false }: { checked: boolean; following?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors duration-150 motion-reduce:transition-none ${
        checked ? "border-accent bg-accent" : following ? "border-dashed border-accent" : "border-ink-subtle"
      }`}
    >
      {checked && <span className="h-1.5 w-1.5 rounded-full bg-surface" />}
    </span>
  );
}
