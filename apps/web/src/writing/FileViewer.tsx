import type { PictureUsesResponse } from "@ink/schemas";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Skeleton } from "../ui/Skeleton";
import { TrashIcon } from "../ui/TrashIcon";
import { ChevronSideIcon, DownloadIcon } from "./icons";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const actionText = "touch-44 h-11 text-[13.5px] text-ink/75 transition-colors duration-150 hover:text-ink motion-reduce:transition-none";
const actionButton = `${actionText} border-0! bg-transparent! p-0! disabled:opacity-40 [&>span]:flex [&>span]:items-center [&>span]:gap-1.5`;

type Uses = PictureUsesResponse["items"];
type PreviewProps = {
  title: string;
  wide: boolean;
  native?: boolean;
  onClose: () => void;
  preview: ReactNode;
  metadata: ReactNode;
  uses: Uses | null;
  usesError?: string;
  onOpenPiece: (id: string) => void;
  children: ReactNode;
};

export function fileUseName(use: Uses[number]) {
  return (use.title ?? use.firstLine) || "Untitled";
}

export function FileViewer({ title, wide, native, onClose, preview, metadata, uses, usesError, onOpenPiece, children }: PreviewProps) {
  return <Dialog title={title} titleClassName="min-w-0 truncate" wide={wide} native={native} onClose={onClose} className="h-[720px] w-[1040px]">
    <div className={`flex min-h-0 grow ${wide ? "flex-row" : "flex-col overflow-y-auto"}`}>
      <div className={`relative shrink-0 bg-ground ${wide ? "min-h-0 min-w-0 grow" : "min-h-[280px]"}`}>
        {preview}
      </div>
      <div className={`box-border flex shrink-0 flex-col gap-5 px-[var(--page-gutter)] py-5 wide:px-6 ${wide ? "w-[300px] overflow-y-auto border-l border-line" : ""}`}>
        <div className="text-[13px] leading-5 text-ink-muted">{metadata}</div>
        <section aria-label="Used in">
          <div className="mb-1.5 text-[13px] text-ink-muted">Used in</div>
          {usesError ? <p role="status" className="m-0 text-sm">{usesError}</p> : uses === null ? (
            <div role="status" aria-label="Finding where it’s used" className="flex flex-col gap-2 pt-0.5">
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-4 w-3/5" />
            </div>
          ) : uses.length === 0 ? (
            <div className="text-[14px]">Not in any piece yet.</div>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {uses.map((use) => (
                <li key={use.id}>
                  <a
                    href={`/p/${use.id}`}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                      event.preventDefault();
                      onOpenPiece(use.id);
                    }}
                    className={`touch-44 block truncate py-1.5 font-serif text-base leading-6 text-accent no-underline hover:underline hover:underline-offset-4 ${focusRing}`}
                  >
                    {fileUseName(use)}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="mt-auto">{children}</div>
      </div>
    </div>
  </Dialog>;
}

type ActionsProps = {
  kind: "PDF" | "picture";
  prepareAbove?: boolean;
  download?: { url: string; name: string };
  onPrepare?: () => void;
  onRequestDelete: () => void;
  deleteDisabled?: boolean;
  confirmation?: string;
  deleteError?: string;
  deleting: boolean;
  onDelete: () => void;
  onCancel: () => void;
};

export function FileViewerActions({ kind, prepareAbove, download, onPrepare, onRequestDelete, deleteDisabled, confirmation, deleteError, deleting, onDelete, onCancel }: ActionsProps) {
  const keep = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const confirming = Boolean(confirmation);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (confirming) keep.current?.focus();
    else if (restoreFocus.current) {
      remove.current?.focus();
      restoreFocus.current = false;
    }
  }, [confirming]);

  if (confirmation) return <>
    <p className="m-0 mb-3 text-sm leading-5">{confirmation}</p>
    {deleteError && <p role="alert" className="m-0 mb-3 text-sm">{deleteError}</p>}
    <div className="flex gap-2">
      <Button look="main" busy={deleting} onClick={onDelete} className="h-10 text-sm">Delete</Button>
      <Button ref={keep} onClick={() => {
        restoreFocus.current = true;
        onCancel();
      }} disabled={deleting} className="h-10 text-sm">Keep it</Button>
    </div>
  </>;

  const downloadLabel = <><DownloadIcon size={15} />Download</>;
  const prepare = onPrepare && <Button onClick={onPrepare} className={`${actionButton} self-start`}>Split or compress PDF</Button>;
  return <div className="flex flex-col">
    {prepareAbove && prepare}
    <div className="flex items-center justify-between gap-3 border-t border-line pt-2">
      {download
        ? <a href={download.url} download={download.name} className={`${actionText} inline-flex items-center gap-1.5 no-underline ${focusRing}`}>{downloadLabel}</a>
        : <Button disabled className={actionButton}>{downloadLabel}</Button>}
      <Button ref={remove} aria-label={`Delete ${kind}`} onClick={onRequestDelete} disabled={deleteDisabled}
        className={`${actionButton} hover:text-danger! focus-visible:text-danger!`}>
        <TrashIcon size={14} />Delete
      </Button>
    </div>
    {!prepareAbove && prepare}
  </div>;
}

export function FileViewerNavigation({ previous, next, label, keyboard = false }: {
  previous?: () => void;
  next?: () => void;
  label: "picture" | "page";
  keyboard?: boolean;
}) {
  if (!previous && !next) return null;
  const control = (direction: "left" | "right", text: string, onClick?: () => void) =>
    <Button aria-label={text} title={keyboard ? `${text} (${direction === "left" ? "←" : "→"})` : text}
      disabled={!onClick} onClick={onClick}
      className="touch-44 pointer-events-auto grid size-9! place-items-center rounded-full! border-line-strong bg-surface/90 p-0! shadow-[var(--shadow-control)] backdrop-blur-sm hover:bg-surface disabled:pointer-events-none disabled:opacity-0">
      <ChevronSideIcon size={16} dir={direction} />
    </Button>;

  return <div className="pointer-events-none absolute inset-x-3 top-1/2 flex -translate-y-1/2 justify-between">
    {control("left", `Previous ${label}`, previous)}
    {control("right", `Next ${label}`, next)}
  </div>;
}
