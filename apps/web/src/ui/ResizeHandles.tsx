import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { BlockAlignment } from "@ink/schemas";
import { Button } from "./Button";

type Axis = "width" | "height" | "corner";
type Dimension = {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
};

export type ResizeGripPalette = { background: string; mark: string };

export function ResizeHandles({ width, height, aspect, alignment = "center", palette, inline = false, getColumnWidth, onResizeStart, onResizeEnd, onEscape }: {
  width: Dimension;
  height?: Dimension;
  aspect?: number;
  alignment?: BlockAlignment;
  palette?: ResizeGripPalette;
  inline?: boolean;
  getColumnWidth: () => number | undefined;
  onResizeStart?: () => void;
  onResizeEnd: () => void;
  onEscape: () => void;
}) {
  const onLeft = alignment === "right";
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointer: number; axis: Axis; x: number; y: number; value: number; column: number; moved: boolean; end: () => void } | null>(null);
  useEffect(() => () => {
    const active = drag.current;
    drag.current = null;
    active?.end();
  }, []);

  const startResize = (event: PointerEvent<HTMLButtonElement>, axis: Axis, value: number) => {
    const column = getColumnWidth();
    if (!column || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    onResizeStart?.();
    setDragging(true);
    drag.current = {
      pointer: event.pointerId,
      axis,
      x: event.clientX,
      y: event.clientY,
      value,
      column,
      moved: false,
      end: onResizeEnd
    };
  };

  const trackResize = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.moved && Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
    start.moved = true;
    if (start.axis === "height") {
      height?.onChange(start.value + dy);
    } else {
      const signedWidth = (onLeft ? -dx : dx) * 100 / start.column;
      // Beyond the column both edges expand at half the rate.
      const toFullWidth = (100 - start.value) * (start.value <= 100 ? 1 : 0.5);
      const nextWidth = alignment === "center" ? start.value + 2 * signedWidth
        : 100 + (signedWidth - toFullWidth) * (signedWidth > toFullWidth ? 2 : 1);
      const verticalWidth = start.value + (aspect ?? 1) * dy * 100 / start.column;
      const next = start.axis === "corner" ? (nextWidth + verticalWidth) / 2 : nextWidth;
      width.onChange(Math.round(next));
    }
  };

  const finishResize = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    onResizeEnd();
  };

  const renderHandle = (axis: Axis, { min, max, value, step, onChange }: Dimension) => {
    const vertical = axis === "height";
    const edge = onLeft ? "left-1" : "right-1";
    const position = axis === "width" ? `absolute! ${edge} top-1/2 -translate-y-1/2 ${onLeft ? "[place-items:center_start]" : "[place-items:center_end]"} cursor-ew-resize!`
      : vertical ? "absolute! left-1/2 bottom-1 -translate-x-1/2 [place-items:end_center] cursor-ns-resize!"
      : `${inline ? "relative place-items-center" : `absolute! ${edge} bottom-1 ${onLeft ? "[place-items:end_start]" : "place-items-end"}`} ${onLeft ? "cursor-nesw-resize!" : "cursor-nwse-resize!"}`;
    const grip = axis === "width" ? "h-6 w-[3px] rounded-full bg-current"
      : vertical ? "h-[3px] w-6 rounded-full bg-current" : `size-4 border-b-2 border-current ${onLeft ? "rounded-bl-[5px] border-l-2" : "rounded-br-[5px] border-r-2"}`;
    return (
      <Button
        key={axis}
        data-attachment-grip
        data-dragging={dragging}
        style={palette && { "--resize-grip-mark": palette.mark, "--resize-grip-background": palette.background } as CSSProperties}
        role="slider"
        aria-label={axis === "corner" ? "Picture size" : `Preview ${axis}`}
        aria-orientation={vertical ? "vertical" : "horizontal"}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={`${value} ${vertical ? "pixels" : "percent"}`}
        title={axis === "corner" ? "Drag or use arrow keys to resize the picture" : `Drag or use arrow keys to resize ${axis}`}
        className={`z-10 grid size-11 shrink-0 touch-none border-0! bg-transparent! p-1! focus-visible:outline-none! ${position}`}
        onPointerDown={(event) => startResize(event, axis, value)}
        onPointerMove={trackResize}
        onPointerUp={finishResize}
        onPointerCancel={finishResize}
        onLostPointerCapture={finishResize}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onEscape();
            return;
          }
          const next = event.key === "ArrowRight" || event.key === "ArrowUp" ? value + step
            : event.key === "ArrowLeft" || event.key === "ArrowDown" ? value - step
            : event.key === "Home" ? min : event.key === "End" ? max : null;
          if (next === null) return;
          event.preventDefault();
          onChange(next);
          onResizeEnd();
        }}
      >
        <span aria-hidden="true" data-resize-grip className={`block text-[color:var(--resize-grip-mark,var(--ink))] drop-shadow-[0_0_1px_var(--resize-grip-background,var(--surface))] ${grip}`} />
      </Button>
    );
  };

  return height ? <>{renderHandle("width", width)}{renderHandle("height", height)}</> : renderHandle("corner", width);
}
