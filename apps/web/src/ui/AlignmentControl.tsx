import { useId, type KeyboardEventHandler } from "react";
import type { BlockAlignment } from "@ink/schemas";

const choices = [
  { value: "left", label: "Left", shortStart: 3, shortEnd: 12 },
  { value: "center", label: "Center", shortStart: 5.5, shortEnd: 14.5 },
  { value: "right", label: "Right", shortStart: 8, shortEnd: 17 }
] as const;

export function AlignmentIcon({ value }: { value: BlockAlignment }) {
  const choice = choices.find((choice) => choice.value === value)!;
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d={`M3 5h14M${choice.shortStart} 10H${choice.shortEnd}M3 15h14`} />
  </svg>;
}

export function AlignmentControl({ value, onChange, label = "Alignment", onKeyDown }: {
  value: BlockAlignment;
  onChange: (value: BlockAlignment) => void;
  label?: string;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
}) {
  const name = useId();
  return <fieldset className="action-chip-alignment ink-segmented-track grid min-w-0 grid-cols-3">
    <legend className="sr-only">{label}</legend>
    {choices.map((choice) => (
      <label key={choice.value} title={choice.label} className="action-chip-choice ink-segmented-option relative grid place-items-center">
        <input type="radio" name={name} aria-label={choice.label} value={choice.value} checked={value === choice.value}
          onKeyDown={onKeyDown} onChange={() => onChange(choice.value)}
          className="absolute inset-0 m-0 size-full cursor-pointer opacity-0" />
        <AlignmentIcon value={choice.value} />
      </label>
    ))}
  </fieldset>;
}
