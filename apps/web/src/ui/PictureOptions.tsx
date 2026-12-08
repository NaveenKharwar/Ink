import type { ReactNode } from "react";
import { ActionPill } from "./ActionPill";

type Option = { label: string; onClick: () => void; icon?: ReactNode; tone?: "danger" };

type Props = {
  options: Option[];
  /** Waiting (a picture is uploading): the loader takes the options' place. */
  busy?: boolean;
  /** Always shown (a tapped picture on a phone, or Move); otherwise only on hover or focus. */
  shown?: boolean;
  className?: string;
};

// The small floating chip on a picture (the cover, a picture in Notes), built on ActionPill (`look="chip"`).
export function PictureOptions({ options, busy = false, shown = false, className = "" }: Props) {
  return (
    <ActionPill
      look="chip"
      placement="corner"
      shown={shown}
      busy={busy}
      busyLabel="Adding the picture"
      className={className}
      actions={options.map((o) => ({
        label: o.label,
        icon: o.icon,
        iconOnly: Boolean(o.icon),
        tone: o.tone,
        onClick: o.onClick
      }))}
    />
  );
}
