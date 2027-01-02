import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ConfirmRemoveContent } from "./ConfirmRemoveContent";
import type { RemoveConfirmationCopy } from "./removeConfirmation";

type Props = {
  copy?: RemoveConfirmationCopy;
  title?: string;
  filename?: string;
  description?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Compact, content-driven confirmation modal sheet for destructive block and cover removals.
 * Uses the native top-layer <dialog> for Escape dismissal, backdrop click, focus trap, and focus return.
 */
export function ConfirmRemoveDialog({ copy, title, filename, description, confirmLabel, onConfirm, onCancel }: Props) {
  const resolved: RemoveConfirmationCopy = copy ?? {
    title: title ?? "",
    filename,
    description: description ?? "",
    confirmLabel: confirmLabel ?? "Remove"
  };
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    const frame = requestAnimationFrame(() => cancelRef.current?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(frame);
      dialog.close();
      openerRef.current?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.target === dialogRef.current) onCancel();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [onCancel]);

  return createPortal(
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-label={resolved.title}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="m-auto w-[min(360px,calc(100vw-32px))] overflow-hidden rounded-xl border border-line-strong bg-surface p-0 font-sans text-ink shadow-[var(--shadow-dialog)] backdrop:bg-scrim"
    >
      <ConfirmRemoveContent
        copy={resolved}
        variant="dialog"
        cancelRef={cancelRef}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    </dialog>,
    document.body
  );
}
