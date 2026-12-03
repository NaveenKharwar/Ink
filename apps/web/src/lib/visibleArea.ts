import { useEffect, useState } from "react";

// Below this, the gap is the browser's own bars moving, not a keyboard.
const MIN_KEYBOARD_PX = 80;

export type VisibleArea = { top: number; height: number; keyboard: number };

export function visibleAreaFor(windowHeight: number, viewport: { height: number; offsetTop: number }, editing: boolean): VisibleArea {
  const covered = Math.round(windowHeight - viewport.height - viewport.offsetTop);
  const keyboard = editing && covered >= MIN_KEYBOARD_PX ? covered : 0;
  return {
    top: keyboard ? Math.round(viewport.offsetTop) : 0,
    height: keyboard ? Math.round(viewport.height) : 0,
    keyboard
  };
}

/**
 * The part of the screen the phone actually shows. Phones don't shrink the page for the
 * keyboard: they slide it over the page and may pan the page up a little. The visual viewport
 * places the app above the keyboard while a field is focused. Without the keyboard, CSS's
 * dynamic viewport handles the browser bars. `keyboard` is how much the keyboard covers
 * (0 when closed). Null where it doesn't apply (desktop).
 */
export function useVisibleArea(enabled: boolean): VisibleArea | null {
  const [area, setArea] = useState<VisibleArea | null>(null);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!enabled || !viewport) {
      setArea(null);
      return;
    }
    const update = () => {
      const focused = document.activeElement;
      const editing =
        focused instanceof HTMLElement &&
        (focused.isContentEditable || focused.matches("input, textarea, select"));
      const { top, height, keyboard } = visibleAreaFor(window.innerHeight, viewport, editing);
      setArea((previous) =>
        previous?.top === top && previous.height === height && previous.keyboard === keyboard
          ? previous
          : { top, height, keyboard }
      );
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [enabled]);

  return area;
}
