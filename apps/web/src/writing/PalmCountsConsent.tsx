import { Button } from "../ui/Button";
import { CloseIcon } from "./icons";
import type { PalmCountsChoice } from "./palmCounts";

type Props = { choice: PalmCountsChoice | null; expanded: boolean; failed: boolean; onExpand: () => void; onChoose: (choice: PalmCountsChoice) => void; onDismiss?: () => void };
export function PalmCountsConsent({ choice, expanded, failed, onExpand, onChoose, onDismiss }: Props) {
  return <div className="shrink-0 border-b border-line bg-surface px-4 py-2 font-sans text-sm text-ink wide:px-6">
    <div className="flex items-center justify-between gap-2">
      <button type="button" className="min-h-11 cursor-pointer border-0 bg-transparent p-0 text-left text-sm text-ink-muted underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-accent" onClick={onExpand} aria-expanded={expanded}>
        {choice === "yes" ? "Sharing palm-rejection counts" : choice === "no" ? "Palm-rejection count settings" : "Help improve palm rejection"}
      </button>
      {onDismiss && <Button aria-label="Dismiss palm-rejection notice" title="Dismiss" className="flex size-11 shrink-0 items-center justify-center rounded-full! border-0! bg-transparent px-0! text-ink-muted hover:bg-row-hover hover:text-ink" onClick={onDismiss}><CloseIcon size={16} /></Button>}
    </div>
    {expanded && <div className="max-w-[720px] pb-2">
      <div className="max-h-[22dvh] overflow-y-auto">
        <p className="m-0 text-sm leading-5 text-ink-muted">If you agree, Ink sends counts of contacts, completed strokes, canceled contacts and undo actions when you switch modes or close the reader. Ink counts each selected mode separately. The report includes your selected Finger or Stylus mode, or Mouse on a device without touch, broad device and browser categories, and the palm-rejection version. It contains no marks, writing, document names, account IDs, device IDs or full browser identifier. Network services may see your IP address and browser information.</p>
        <p className="mt-2 mb-0 text-sm leading-5 text-ink-muted">Daily totals are kept for 90 days. This choice applies to this account in this browser. You can change it here; individual contributions can’t be removed from combined totals.</p>
      </div>
      {failed && <p role="alert" className="mt-2 mb-0 text-sm text-danger">Your choice couldn’t be saved on this device.</p>}
      <div className="mt-2 flex flex-wrap gap-2"><Button look="main" onClick={() => onChoose("yes")}>Share counts</Button><Button onClick={() => onChoose("no")}>Don’t share</Button></div>
    </div>}
  </div>;
}
