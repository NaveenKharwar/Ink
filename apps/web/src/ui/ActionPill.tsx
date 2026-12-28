import { type ComponentProps, type ReactNode } from "react";
import { Loader } from "./Loader";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export type ActionPillItem = {
  key?: string;
  label: string;
  icon?: ReactNode;
  iconOnly?: boolean;
  onClick: () => void;
  active?: boolean;
  tone?: "default" | "accent" | "danger";
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
};

type Props = {
  actions: ActionPillItem[];
  /** "glass" = frosted pill (All writing quick actions); "chip" = crisp surface chip (pictures). */
  look?: "glass" | "chip";
  /** "corner" = top-right inside a `group` parent; "inline" = in normal flow. */
  placement?: "corner" | "inline";
  /** Always visible when true; otherwise reveals on `group-hover` or `group-focus-within`. */
  shown?: boolean;
  busy?: boolean;
  busyLabel?: string;
  /** Optional custom trailing content (such as an inline delete confirmation). */
  trailing?: ReactNode;
  className?: string;
};

export type ControlDensity = "compact" | "default";

export function ActionChip({ density = "compact", className = "", ...props }: ComponentProps<"div"> & {
  density?: ControlDensity;
}) {
  return <div {...props} data-density={density} className={`action-chip ${className}`} />;
}

const chipPlacement = {
  inline: "",
  "top-end": "absolute top-3 right-3",
  "top-start": "absolute top-1 left-1 z-40 max-w-[calc(100%-8px)]"
};

export function ActionChipToolbar({ placement = "inline", density = "compact", className = "", ...props }: ComponentProps<"div"> & {
  placement?: keyof typeof chipPlacement;
  density?: ControlDensity;
}) {
  return <ActionChip {...props} density={density} className={`action-chip-toolbar ${chipPlacement[placement]} ${className}`} />;
}

export function ActionChipButton({ iconOnly = false, tone = "default", className = "", children, ...props }: ComponentProps<"button"> & {
  iconOnly?: boolean;
  tone?: ActionPillItem["tone"];
}) {
  return <button type="button" {...props} data-tone={tone} data-icon-only={iconOnly || undefined} className={`action-chip-button ${className}`}>
    <span>{children}</span>
  </button>;
}

function glassTone(tone: ActionPillItem["tone"], active?: boolean): string {
  if (tone === "danger") return "text-danger";
  if (tone === "accent" || active) return "text-accent";
  return "text-ink-muted hover:text-ink focus-visible:text-ink";
}

/**
 * Shared floating action bar/chip used across Ink's pictures and lists. Small `look` and
 * `placement` props adapt it between a frosted glass pill and a crisp surface chip.
 */
export function ActionPill({
  actions,
  look = "glass",
  placement = "corner",
  shown = false,
  busy = false,
  busyLabel = "Working",
  trailing,
  className = ""
}: Props) {
  const isChip = look === "chip";
  const surfaceClass = "gap-0.5 rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg)] px-1.5 py-1 shadow-[var(--shadow-glass)] backdrop-blur-md backdrop-saturate-110";
  const positionClass = placement === "corner" ? "absolute top-2.5 right-2.5 z-10" : "";
  const visibilityClass =
    shown || busy
      ? "pointer-events-auto opacity-100"
      : isChip
        ? "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
        : "pointer-events-none translate-x-1.5 opacity-0 group-hover:pointer-events-auto group-hover:translate-x-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-x-0 group-focus-within:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100";

  const content = busy ? (
    <span className="px-2"><Loader size={14} label={busyLabel} /></span>
  ) : <>
    {actions.map((action) => {
      const props: ComponentProps<"button"> = {
        disabled: action.disabled,
        "aria-label": action.ariaLabel ?? (action.iconOnly ? action.label : undefined),
        title: action.title ?? (action.iconOnly ? action.label : undefined),
        onClick: (event) => {
          event.stopPropagation();
          action.onClick();
        }
      };
      const content = <>{action.icon}{!action.iconOnly && <span>{action.label}</span>}</>;
      const key = action.key ?? action.label;
      return isChip
        ? <ActionChipButton key={key} {...props} iconOnly={action.iconOnly} tone={action.tone ?? (action.active ? "accent" : undefined)}>{content}</ActionChipButton>
        : <button key={key} type="button" {...props}
          className={`flex h-7 cursor-pointer items-center justify-center gap-1 rounded-full border-0 bg-transparent font-sans text-[12px] font-medium whitespace-nowrap transition-colors duration-150 hover:bg-row-hover disabled:cursor-default disabled:opacity-50 motion-reduce:transition-none ${action.iconOnly ? "px-2" : "px-2.5"} ${glassTone(action.tone, action.active)} ${focusRing}`}>
          {content}
        </button>;
    })}
    {trailing}
  </>;

  const visibility = `transition-all duration-150 motion-reduce:transition-none ${visibilityClass} ${className}`;
  if (isChip) {
    return <ActionChipToolbar placement={placement === "corner" ? "top-end" : "inline"} className={visibility}>{content}</ActionChipToolbar>;
  }
  return <div className={`flex items-center ${surfaceClass} ${positionClass} ${visibility}`}>{content}</div>;
}
