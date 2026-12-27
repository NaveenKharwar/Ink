import { MenuDivider, MenuRow } from "../ui/MenuRow";
import { CloseIcon, CompassIcon, FlaskIcon } from "./icons";

type Props = {
  showTour: boolean;
  showEarlyRelease: boolean;
  withTopDivider?: boolean;
  onTour: () => void;
  onDismissTour: () => void;
  onDismissEarlyRelease: () => void;
};

/**
 * Shared secondary notices ("Take a quick tour" and "Early release").
 * Rendered in the blank desktop right margin when visible, or above Profile
 * in the left navigation below 1200px so only one instance exists at a time.
 */
export function MarginNotices({
  showTour,
  showEarlyRelease,
  withTopDivider = false,
  onTour,
  onDismissTour,
  onDismissEarlyRelease
}: Props) {
  if (!showTour && !showEarlyRelease) return null;

  return (
    <div className="shrink-0">
      {withTopDivider && <MenuDivider className="mb-2" />}
      <div className="flex flex-col gap-1">
        {showTour && (
          <div className="flex items-start gap-1">
            <MenuRow
              tall
              icon={
                <span className="mt-0.5 flex text-ink-muted">
                  <CompassIcon size={16} />
                </span>
              }
              onClick={onTour}
              className="items-start py-2"
            >
              <span className="block text-[0.875rem] font-medium leading-5 text-ink">Take a quick tour</span>
              <span className="mt-0.5 block text-[0.75rem] font-normal leading-4 text-ink-muted">5 quiet stops · 1 min</span>
            </MenuRow>
            <button
              type="button"
              aria-label="Dismiss tour invitation"
              onClick={onDismissTour}
              className="touch-44 mt-0.5 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
            >
              <CloseIcon size={14} />
            </button>
          </div>
        )}
        {showEarlyRelease && (
          <div className="flex items-start gap-1">
            <div className="flex min-w-0 grow items-start gap-3 px-3 py-2">
              <span className="mt-0.5 flex w-4 shrink-0 justify-center text-ink-muted">
                <FlaskIcon size={16} />
              </span>
              <div className="min-w-0 grow">
                <div className="text-[0.875rem] font-medium leading-5 text-ink">Early release</div>
                <div className="mt-0.5 text-[0.75rem] font-normal leading-4 text-ink-muted">Current features are free to use.</div>
              </div>
            </div>
            <button
              type="button"
              aria-label="Dismiss early release note"
              onClick={onDismissEarlyRelease}
              className="touch-44 mt-0.5 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
            >
              <CloseIcon size={14} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
