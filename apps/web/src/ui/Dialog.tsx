import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "../writing/icons";

type Props = {
  title: string;
  wide: boolean;
  onClose: () => void;
  focusTitle?: boolean;
  /** Picture picker pilot: use the browser top layer and make the background inert. */
  native?: boolean;
  /** Desktop size of the panel; phones always get the whole screen. */
  className?: string;
  titleClassName?: string;
  /** The caller draws its own close control. The title stays for screen readers and focus. */
  headless?: boolean;
  children: ReactNode;
};

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * Ink's dialog: a panel over a soft scrim on desktop, the whole screen on phones. Escape or ×
 * closes it, Tab stays inside, and focus goes back to where the writer was. Drawn on the page's
 * body, so a moving parent (the phone track) never shifts it.
 */
export function Dialog({ title, wide, onClose, focusTitle = false, native = false, className = "w-[720px] h-[620px]", titleClassName = "", headless = false, children }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const nativePanel = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [nativeOpen, setNativeOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    if (!native) {
      setNativeOpen(false);
      return;
    }
    const dialog = nativePanel.current;
    if (!dialog) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    // Children such as the cropper measure on mount. Mount them in the visible top layer.
    setNativeOpen(true);
    return () => dialog.close();
  }, [native]);

  useEffect(() => {
    if (native && !nativeOpen) return;
    const before = native ? opener.current : document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const el = panel.current;
    if (!focusTitle) el?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => {
      // Unless the choice already moved focus elsewhere (a picture put into the writing).
      const now = document.activeElement;
      const unclaimed = !now || now === document.body || (el?.contains(now) ?? false);
      if (unclaimed && before?.isConnected) before.focus();
    };
  }, [native, nativeOpen]);

  useEffect(() => {
    if (focusTitle) heading.current?.focus({ preventScroll: true });
  }, [focusTitle, title, nativeOpen]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    } else if (e.key === "Tab") {
      const focusable = [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first && last && e.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) {
        e.preventDefault();
        last.focus();
      } else if (first && last && !e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const content = (
    <div
      ref={panel}
      role={native ? undefined : "dialog"}
      aria-modal={native ? undefined : true}
      aria-label={native ? undefined : title}
      onKeyDown={onKeyDown}
      className={`z-50 box-border flex flex-col overflow-hidden bg-surface text-ink ${
        wide
          ? `fixed top-1/2 left-1/2 max-h-[calc(100vh-48px)] max-w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 rounded-panel border border-line-strong shadow-[var(--shadow-dialog)] ${className}`
          : "fixed inset-0 h-dvh"
      }`}
    >
      {headless ? (
        <h2 ref={heading} tabIndex={focusTitle ? -1 : undefined} className="sr-only">{title}</h2>
      ) : (
        <div className="flex h-[60px] shrink-0 items-center justify-between border-b border-line pr-3 pl-[var(--page-gutter)] wide:pl-6">
          <h2 ref={heading} tabIndex={focusTitle ? -1 : undefined} className={`m-0 font-display text-[20px] leading-7 font-normal ${titleClassName}`}>{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="touch-44 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink/75 transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
          >
            <CloseIcon />
          </button>
        </div>
      )}
      {children}
    </div>
  );

  return createPortal(
    native ? (
      <dialog
        ref={nativePanel}
        aria-label={title}
        className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-scrim"
        onCancel={(event) => { event.preventDefault(); onClose(); }}
        onClick={(event) => { if (wide && event.target === event.currentTarget) onClose(); }}
      >
        {nativeOpen && content}
      </dialog>
    ) : (
      <>
        {wide && <div aria-hidden="true" onClick={onClose} className="fixed inset-0 z-40 bg-scrim" />}
        {content}
      </>
    ),
    document.body
  );
}
