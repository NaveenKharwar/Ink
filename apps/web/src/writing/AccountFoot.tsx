import type { LibraryItem } from "@ink/schemas";
import { useState } from "react";
import { account as accountApi, ApiError } from "../lib/api";
import { downloadAllWriting, exportDownloadMessage, type ExportResult, type Progress } from "../lib/export/downloadAll";
import { usePictureList } from "../lib/pictures";
import { seasonPlace, type SeasonSet } from "../lib/seasons";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { MenuRow } from "../ui/MenuRow";
import { CheckCircleIcon } from "./icons";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type DownloadState = { kind: "idle" } | { kind: "working"; progress: Progress | null } | { kind: "done"; result: ExportResult } | { kind: "failed" };

/** "Download all my writing", shared by the Profile row and the delete window. */
function useDownload(timeZone: string, set: SeasonSet) {
  const [state, setState] = useState<DownloadState>({ kind: "idle" });
  const start = async () => {
    if (state.kind === "working") return;
    setState({ kind: "working", progress: null });
    try {
      const result = await downloadAllWriting(timeZone, set, (progress) => setState({ kind: "working", progress }));
      setState({ kind: "done", result });
    } catch {
      setState({ kind: "failed" });
    }
  };
  return { state, start };
}

function progressText(state: DownloadState): string | null {
  if (state.kind === "working") {
    const p = state.progress;
    if (!p) return "Getting your writing ready…";
    if (p.pdfs) return `Adding your PDFs, ${p.pdfsDone} of ${p.pdfs}…`;
    if (p.pictures > 0) return `Adding your pictures, ${p.picturesDone} of ${p.pictures}…`;
    return `Getting your writing ready… ${p.pieces} ${p.pieces === 1 ? "piece" : "pieces"}`;
  }
  if (state.kind === "done") return exportDownloadMessage(state.result);
  if (state.kind === "failed") return "Ink couldn’t make the download. Check your connection and try again.";
  return null;
}

function DownloadStatus({ state }: { state: DownloadState }) {
  const text = progressText(state);
  const complete = state.kind === "done" && !state.result.missingPictures && !state.result.pictureListUnavailable && !state.result.missingPdfs && !state.result.pdfListUnavailable;
  return (
    <div role="status" className={text ? "mt-2 flex items-start gap-2 text-[13px] leading-[18px] text-ink-muted" : undefined}>
      {complete && (
        <span className="mt-px shrink-0">
          <CheckCircleIcon size={16} />
        </span>
      )}
      {text && <span className={state.kind === "failed" || (state.kind === "done" && !complete) ? "text-ink" : undefined}>{text}</span>}
    </div>
  );
}

type Props = { email: string; items: LibraryItem[] | null; wide: boolean; timeZone: string; set: SeasonSet };

/**
 * Under Sign out at the foot of Profile: "Download all my writing" (any time) and "Delete account",
 * which asks once and then emails the link that deletes the account.
 */
export function AccountFoot({ email, items, wide, timeZone, set }: Props) {
  const download = useDownload(timeZone, set);
  const [deleting, setDeleting] = useState(false);

  return (
    <>
      <h2 className="m-0 text-[16px] leading-[22px] font-semibold">Your data</h2>
      <div className="-mx-3 mt-2">
        <MenuRow tall className="py-2.5 hover:bg-surface-hover" icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3" /></svg>} aria-busy={download.state.kind === "working" || undefined} aria-disabled={download.state.kind === "working" || undefined} onClick={() => void download.start()}>
          <span className="block font-medium">Download all my writing</span>
          <span className="block text-[13px] leading-[18px] text-ink-muted">One ZIP with your synced writing as Markdown, pictures and saved PDFs.</span>
        </MenuRow>
        {!deleting && <div className="px-3">
          <DownloadStatus state={download.state} />
        </div>}
        <MenuRow tall tone="danger" icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" /></svg>} className="mt-1 py-2.5 hover:bg-surface-hover" onClick={() => setDeleting(true)}>
          <span className="block font-medium">Delete account</span>
          <span className="block text-[13px] leading-[18px] text-danger/75">Permanently remove your account and saved data.</span>
        </MenuRow>
      </div>
      {deleting && <DeleteWindow email={email} items={items} wide={wide} timeZone={timeZone} set={set} download={download} onClose={() => setDeleting(false)} />}
    </>
  );
}

type SendState = { kind: "ask" } | { kind: "sending" } | { kind: "sent" } | { kind: "failed"; message: string };

function sendProblem(err: unknown): string {
  if (err instanceof ApiError && err.status === 429) return "Ink can’t send another email just yet. Try again in a while.";
  if (err instanceof ApiError && err.status === 503) return "Ink can’t send email right now. Try again later.";
  if (err instanceof ApiError) return "Something went wrong on our side. Your writing is safe. Try again in a moment.";
  return "You seem to be offline. Check your connection and try again.";
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// Asks once, plainly: how long they have written here and what would go. Keeping the account is the
// main button. Delete only emails the link; the account goes when the writer confirms on its page.
function DeleteWindow({ email, items, wide, timeZone, set, download, onClose }: { email: string; items: LibraryItem[] | null; wide: boolean; timeZone: string; set: SeasonSet; download: ReturnType<typeof useDownload>; onClose: () => void }) {
  const [send, setSend] = useState<SendState>({ kind: "ask" });
  const pictureList = usePictureList();
  const ask = async () => {
    if (send.kind === "sending") return;
    setSend({ kind: "sending" });
    try {
      await accountApi.sendDeleteLink();
      setSend({ kind: "sent" });
    } catch (err) {
      setSend({ kind: "failed", message: sendProblem(err) });
    }
  };

  const oldest = items?.reduce<string | null>((min, i) => (!min || i.createdAt < min ? i.createdAt : min), null) ?? null;
  const since = oldest ? seasonPlace(new Date(oldest), timeZone, set) : null;
  const pieces = items?.length ?? 0;
  const pictures = pictureList.items?.length ?? 0;
  const countsKnown = items !== null && pictureList.items !== null && !pictureList.failed;
  const lost = [
    ...(pieces > 0 ? [count(pieces, "piece", "pieces")] : []),
    ...(pictures > 0 ? [count(pictures, "picture", "pictures")] : []),
    ...(pieces > 1 ? ["what Echoes found between them"] : [])
  ];

  return (
    <Dialog title={send.kind === "sent" ? "Check your inbox" : "Delete your account?"} focusTitle wide={wide} onClose={onClose} className="w-[460px] h-auto">
      <div className="min-h-0 overflow-y-auto px-[var(--page-gutter)] pt-5 pb-6 text-[14px] leading-[21px] wide:px-6">
        {send.kind === "sent" ? (
          <>
            <p className="m-0 [overflow-wrap:anywhere]">
              We sent an email to <span className="font-medium">{email}</span>. Open it and confirm to delete your account.
            </p>
            <p className="mt-2 mb-0 text-ink-muted">The link works once, for 1 hour.</p>
            <Button look="main" className="mt-5" onClick={onClose}>Done</Button>
          </>
        ) : (
          <>
            {!countsKnown ? (
              <p className="m-0">Deleting removes your account and any writing, pictures and memories saved in Ink, on every device.</p>
            ) : lost.length > 0 ? (
              <>
                {since && <p className="mt-0 mb-2">Your oldest saved piece is from <span className="font-medium">{since.name} {since.year}</span>.</p>}
                <p className="m-0">Deleting takes, on every device:</p>
                <ul className="m-0 mt-2 list-disc pl-5 marker:text-ink-subtle">
                  {lost.map((line) => <li key={line}>{line}</li>)}
                </ul>
              </>
            ) : (
              <p className="m-0">This account has no saved writing or pictures. Deleting removes your account on every device.</p>
            )}
            <p className="mt-3 mb-0 text-ink-muted">Deletion is permanent. You can download a copy of your synced writing and pictures first.</p>
            <Button className="mt-3" aria-busy={download.state.kind === "working" || undefined} aria-disabled={download.state.kind === "working" || undefined} onClick={() => void download.start()}>
              {download.state.kind === "working" ? "Preparing download…" : "Download a copy"}
            </Button>
            <DownloadStatus state={download.state} />
            <div role="status" className={send.kind === "failed" ? "mt-3 text-[13px] leading-[18px]" : undefined}>
              {send.kind === "failed" && send.message}
            </div>
            <div className="mt-5 border-t border-line pt-5">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <Button look="main" onClick={onClose}>Keep my account</Button>
                <button
                  type="button"
                  aria-disabled={send.kind === "sending" || undefined}
                  aria-busy={send.kind === "sending" || undefined}
                  onClick={() => void ask()}
                  className={`min-h-11 cursor-pointer border-0 bg-transparent p-0 text-left font-medium text-danger hover:underline hover:decoration-2 aria-disabled:cursor-default aria-disabled:opacity-60 ${focusRing}`}
                >
                  {send.kind === "sending" ? "Sending…" : "Email me a deletion link"}
                </button>
              </div>
              <p className="mt-2 mb-0 text-[13px] leading-[18px] text-ink-muted">Nothing is deleted until you confirm by email.</p>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
