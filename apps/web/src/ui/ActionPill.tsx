import { Fragment, type ComponentProps, type ReactNode } from "react";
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

export function ActionChip({ className = "", ...props }: ComponentProps<"div">) {
  return <div {...props} className={`action-chip ${className}`} />;
}

function toneClass(tone: ActionPillItem["tone"], isChip: boolean, active?: boolean): string {
  if (tone === "danger") {
    return isChip
      ? "text-ink/70 hover:text-danger focus-visible:text-danger"
      : "text-danger hover:text-danger focus-visible:text-danger";
  }
  if (tone === "accent" || active) return "text-accent";
  return isChip ? "text-ink/70 hover:text-ink focus-visible:text-ink" : "text-ink-muted hover:text-ink focus-visible:text-ink";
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
  const surfaceClass = isChip
    ? "h-8"
    : "gap-0.5 rounded-full border border-[var(--glass-border)] bg-[var(--glass-bg)] px-1.5 py-1 shadow-[var(--shadow-glass)] backdrop-blur-md backdrop-saturate-110";
  const positionClass =
    placement === "corner"
      ? isChip
        ? "absolute top-3 right-3"
        : "absolute top-2.5 right-2.5 z-10"
      : "";
  const visibilityClass =
    shown || busy
      ? "pointer-events-auto opacity-100"
      : isChip
        ? "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
        : "pointer-events-none translate-x-1.5 opacity-0 group-hover:pointer-events-auto group-hover:translate-x-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-x-0 group-focus-within:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-x-0 [@media(hover:none)]:opacity-100";

  const Surface = isChip ? ActionChip : "div";
  return (
    <Surface
      className={`flex items-center transition-all duration-150 motion-reduce:transition-none ${surfaceClass} ${positionClass} ${visibilityClass} ${className}`}
    >
      {busy ? (
        <span className="px-2">
          <Loader size={14} label={busyLabel} />
        </span>
      ) : (
        <>
          {actions.map((action, i) => (
            <Fragment key={action.key ?? action.label}>
              {isChip && i > 0 && <span aria-hidden="true" className="action-chip-divider" />}
              <button
                type="button"
                disabled={action.disabled}
                aria-label={action.ariaLabel ?? (action.iconOnly ? action.label : undefined)}
                title={action.title ?? (action.iconOnly ? action.label : undefined)}
                onClick={(e) => {
                  e.stopPropagation();
                  action.onClick();
                }}
                className={`flex h-7 cursor-pointer items-center justify-center gap-1 border-0 bg-transparent font-sans font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-default disabled:opacity-50 motion-reduce:transition-none ${
                  isChip
                    ? `touch-44 rounded-md text-[13px] ${action.iconOnly ? "px-2" : "px-2.5"}`
                    : `rounded-full text-[12px] hover:bg-row-hover ${action.iconOnly ? "px-2" : "px-2.5"}`
                } ${toneClass(action.tone, isChip, action.active)} ${focusRing}`}
              >
                {action.icon}
                {!action.iconOnly && <span>{action.label}</span>}
              </button>
            </Fragment>
          ))}
          {trailing}
        </>
      )}
    </Surface>
  );
}
