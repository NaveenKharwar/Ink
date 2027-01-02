import type { AnchorHTMLAttributes, ButtonHTMLAttributes, MouseEvent, ReactNode } from "react";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const TONES = {
  ink: "text-ink",
  // Quiet until the writer reaches for it: darkens on hover and press.
  muted: "text-ink-muted hover:text-ink active:text-ink",
  danger: "text-danger"
};

type BaseProps = {
  children: ReactNode;
  /** The mark in front of the label (an icon, a season mark). */
  icon?: ReactNode;
  /** What sits at the end of the row: a count, a chevron, a switch. */
  trailing?: ReactNode;
  /** The row for the screen or choice that is open: a soft background and a bold label. */
  selected?: boolean;
  tone?: keyof typeof TONES;
  /** Two lines (a label and what it does): at least 56px tall on touch, 52px on desktop. */
  tall?: boolean;
  /** Lines up under the labels of rows that have an icon. */
  indent?: boolean;
  /** A field-like row on the page's surface (Search), not a list row. */
  field?: boolean;
  /** As wide as its words, for answers that share a row. */
  inline?: boolean;
  /** Optional destination URL; renders as an <a> link while keeping client-side onClick. */
  href?: string;
};

type Props = BaseProps & Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof BaseProps> & Pick<AnchorHTMLAttributes<HTMLAnchorElement>, "target" | "rel">;

// The one row of every menu: the left menu, the foot of Echoes. At least 44px tall on touch
// (<1200px) and 36px on desktop pointer screens, with one padding and one way to show the open one.
export function MenuRow({ icon, trailing, selected = false, tone = "ink", tall = false, indent = false, field = false, inline = false, href, className = "", onClick, children, ...rest }: Props) {
  const classes = `box-border flex ${tall ? "min-h-14 wide:min-h-[52px] py-2" : "min-h-11 wide:min-h-9"} ${inline ? "w-auto" : "w-full"} cursor-pointer items-center gap-3 rounded-md text-left text-[0.875rem] leading-5 no-underline transition-colors duration-150 motion-reduce:transition-none disabled:cursor-default ${
    indent ? "pr-3 pl-10" : "px-3"
  } ${
    field
      ? "border border-line bg-surface hover:border-line-strong"
      : selected
        ? "border-0 bg-surface-hover"
        : "border-0 bg-transparent hover:bg-row-hover"
  } ${TONES[tone]} ${focusRing} ${className}`;

  const content = (
    <>
      {icon && <span className="flex w-4 shrink-0 justify-center">{icon}</span>}
      <span className={`min-w-0 grow ${selected ? "font-semibold" : ""}`}>{children}</span>
      {trailing}
    </>
  );

  if (href) {
    return (
      <a
        href={href}
        aria-current={selected ? "page" : undefined}
        onClick={(e: MouseEvent<HTMLAnchorElement>) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          onClick?.(e as unknown as MouseEvent<HTMLButtonElement>);
        }}
        {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}
        className={classes}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      aria-current={selected ? "page" : undefined}
      onClick={onClick}
      {...rest}
      className={classes}
    >
      {content}
    </button>
  );
}

/** The hairline between groups of rows. */
export function MenuDivider({ className = "" }: { className?: string }) {
  return <div role="separator" className={`mx-1 my-1.5 h-px shrink-0 bg-line ${className}`} />;
}

/**
 * The foot of a menu: a hairline, then the options under it. It sits on a solid surface so a list
 * that fades above it never runs into it. The host gives it its side and bottom room.
 */
export function MenuFoot({ children, className = "", ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={`shrink-0 bg-sheet ${className}`}>
      <MenuDivider />
      <div className="pt-2">{children}</div>
    </div>
  );
}

/** The switch at the end of a switch row; the row itself carries role="switch". */
export function MenuSwitch({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`relative h-6 w-10 shrink-0 rounded-full transition-colors duration-150 motion-reduce:transition-none ${on ? "bg-accent" : "bg-ink-subtle"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface transition-[left] duration-150 motion-reduce:transition-none ${on ? "left-[18px]" : "left-0.5"}`} />
    </span>
  );
}

/** A small grey heading over a group of rows ("Library", "Seasons"). */
export function MenuLabel({ children }: { children: ReactNode }) {
  return <h2 className="m-0 px-3 pb-1.5 text-[0.8125rem] font-normal text-ink-muted">{children}</h2>;
}

/** A count at the end of a row. */
export function MenuCount({ children }: { children: ReactNode }) {
  return <span className="shrink-0 text-[0.8125rem] font-normal tabular-nums text-ink-muted">{children}</span>;
}
