import { useRef, type KeyboardEvent, type RefObject } from "react";
import { Button } from "./Button";
import type { RemoveConfirmationCopy } from "./removeConfirmation";

type Props = {
  copy: RemoveConfirmationCopy;
  /** Contextual desktop popover or compact mobile modal sheet. */
  variant: "popover" | "dialog";
  /** Renders the title inside the body (false when a submenu back-button header shows it). */
  showHeader?: boolean;
  cancelRef?: RefObject<HTMLButtonElement | null>;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  onCancel: () => void;
  onConfirm: () => void;
};

/**
 * Shared layout, filename wrapping, double-click guard, and destructive button styling
 * for both desktop contextual removal popovers and mobile confirmation dialogs.
 */
export function ConfirmRemoveContent({
  copy,
  variant,
  showHeader = true,
  cancelRef,
  onKeyDown,
  onCancel,
  onConfirm
}: Props) {
  const confirmed = useRef(false);
  const isDialog = variant === "dialog";

  const handleConfirm = () => {
    if (confirmed.current) return;
    confirmed.current = true;
    onConfirm();
  };

  return (
    <div className={isDialog ? "confirm-remove-dialog-body" : "confirm-remove-popover-body"}>
      <div className="flex min-w-0 flex-col gap-1.5">
        {showHeader && (
          <h2 className={isDialog ? "m-0 text-[16px] font-medium leading-snug text-ink" : "m-0 text-[13px] font-medium leading-snug text-ink"}>
            {copy.title}
          </h2>
        )}
        {copy.filename && (
          <div className="confirm-remove-filename-box">
            <p
              title={copy.filename}
              data-confirm-filename
              className="confirm-remove-filename"
            >
              {copy.filename}
            </p>
          </div>
        )}
        <p className={isDialog ? "m-0 text-[13.5px] leading-relaxed text-ink-muted" : "m-0 text-[12.5px] leading-snug text-ink-muted"}>
          {copy.description}
        </p>
      </div>
      <div className={isDialog ? "confirm-remove-actions confirm-remove-actions-dialog" : "confirm-remove-actions confirm-remove-actions-popover"}>
        <Button
          ref={cancelRef}
          data-cancel-remove
          onKeyDown={onKeyDown}
          onClick={onCancel}
          className={isDialog ? "confirm-remove-btn confirm-remove-btn-dialog" : "confirm-remove-btn confirm-remove-btn-popover"}
        >
          Cancel
        </Button>
        <Button
          data-confirm-remove
          onKeyDown={onKeyDown}
          onClick={handleConfirm}
          className={isDialog
            ? "confirm-remove-btn confirm-remove-btn-dialog confirm-remove-danger"
            : "confirm-remove-btn confirm-remove-btn-popover confirm-remove-danger"}
        >
          {copy.confirmLabel}
        </Button>
      </div>
    </div>
  );
}
