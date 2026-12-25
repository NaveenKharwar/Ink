import { fromBase64, toBase64, type PieceVersion } from "@ink/schemas";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pieces } from "../lib/api";
import { diffVersionBlocks, formatVersionTime, type ChangedBlock, type DiffOp, type PieceBridge } from "../lib/versionDiff";
import { EchoesSkeleton } from "../ui/Skeleton";
import { HistoryIcon } from "./icons";

type Props = {
  pieceId: string;
  exists: boolean;
  shown: boolean;
  saveTick: number;
  pieceBridge: PieceBridge | null;
  onQuietNote: (text: string) => void;
  onRestored?: () => void;
};

const focus = "focus-ring";
const linkClass =
  `relative cursor-pointer border-0 border-b-[1.5px] border-dotted border-accent bg-transparent p-0 text-[14px] text-accent before:absolute before:-inset-x-3 before:-inset-y-[14px] before:content-[''] ${focus}`;

function DiffRuns({ ops }: { ops: DiffOp[] }) {
  return (
    <>
      {ops.map((op, index) => {
        if (op.kind === "del") {
          return (
            <del key={index} className="ink-diff-del">
              <span className="sr-only">Removed: </span>
              {op.text}
            </del>
          );
        }
        if (op.kind === "add") {
          return (
            <ins key={index} className="ink-diff-add">
              <span className="sr-only">Added: </span>
              {op.text}
            </ins>
          );
        }
        return <span key={index}>{op.text}</span>;
      })}
    </>
  );
}

// Chronological feed of earlier saved changes for the open piece. Each entry shows only the
// changed blocks (removed words muted and struck through, added words in a soft accent wash)
// so the writer can bring back one part without changing the rest, or restore a whole version.
export function PieceHistory({ pieceId, exists, shown, saveTick, pieceBridge, onQuietNote, onRestored }: Props) {
  const [versions, setVersions] = useState<PieceVersion[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [liveTick, setLiveTick] = useState(0);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [confirmVersionId, setConfirmVersionId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const restoreBtnRefs = useRef(new Map<string, HTMLButtonElement>());
  const cancelConfirmRef = useRef<HTMLButtonElement>(null);

  const dismissConfirm = useCallback((returnToId?: string | null) => {
    setConfirmVersionId(null);
    if (!returnToId) return;
    requestAnimationFrame(() => {
      restoreBtnRefs.current.get(returnToId)?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    if (!confirmVersionId) return;
    const frame = requestAnimationFrame(() => {
      cancelConfirmRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [confirmVersionId]);

  useEffect(() => {
    setPickedKey(null);
    setConfirmVersionId(null);
  }, [pieceId]);

  useEffect(() => {
    if (!pickedKey && !confirmVersionId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      if (confirmVersionId) {
        dismissConfirm(confirmVersionId);
      } else {
        setPickedKey(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [pickedKey, confirmVersionId, dismissConfirm]);

  useEffect(() => {
    if (!pieceBridge) return;
    return pieceBridge.subscribe(() => setLiveTick((n) => n + 1));
  }, [pieceBridge]);

  useEffect(() => {
    if (!shown || !exists) return;
    const controller = new AbortController();
    setLoading((prev) => prev || versions.length === 0);
    setFailed(false);
    pieces
      .versions(pieceId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setVersions(res.items);
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFailed(true);
        setLoading(false);
      });
    return () => controller.abort();
  }, [pieceId, exists, shown, saveTick, reloadNonce]);

  const live = useMemo(() => {
    void liveTick;
    return pieceBridge?.snapshot() ?? null;
  }, [pieceBridge, liveTick]);

  const entries = useMemo(() => {
    return versions.map((version, index) => {
      const newer =
        index === 0 && live
          ? { title: live.title, content: live.content }
          : index > 0
            ? { title: versions[index - 1]!.title, content: versions[index - 1]!.content }
            : { title: version.title, content: version.content };
      const diff = diffVersionBlocks({ title: version.title, content: version.content }, newer);
      return {
        version,
        time: formatVersionTime(version.createdAt),
        diff
      };
    });
  }, [versions, live]);

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        onQuietNote(label);
      } catch {
        onQuietNote("Could not copy to clipboard");
      }
      setPickedKey(null);
    },
    [onQuietNote]
  );

  const bringPartBack = useCallback(
    (block: ChangedBlock) => {
      if (!pieceBridge || !block.oldNode) return;
      if (pieceBridge.restoreBlock(block)) {
        setPickedKey(null);
        onQuietNote("Part brought back");
        onRestored?.();
      }
    },
    [pieceBridge, onQuietNote, onRestored]
  );

  const bringTitleBack = useCallback(
    (oldTitle: string | null) => {
      if (!pieceBridge) return;
      pieceBridge.restoreTitle(oldTitle);
      setPickedKey(null);
      onQuietNote("Earlier title brought back");
      onRestored?.();
    },
    [pieceBridge, onQuietNote, onRestored]
  );

  const restoreWhole = useCallback(
    async (versionId: string) => {
      if (!pieceBridge || restoringId) return;
      setRestoringId(versionId);
      try {
        await pieceBridge.flush();
        const vector = toBase64(pieceBridge.snapshot().stateVector);
        const outcome = await pieces.restoreVersion(pieceId, versionId, vector);
        pieceBridge.applyRemoteRestore(fromBase64(outcome.update), fromBase64(outcome.stateVector));
        setConfirmVersionId(null);
        setPickedKey(null);
        setReloadNonce((n) => n + 1);
        onQuietNote("Earlier version restored");
        onRestored?.();
      } catch {
        onQuietNote("Couldn't restore that version");
      } finally {
        setRestoringId(null);
      }
    },
    [pieceBridge, pieceId, restoringId, onQuietNote, onRestored]
  );

  if (!exists) {
    return (
      <p className="m-0 px-6 py-5 leading-[1.5] text-ink-muted">
        No earlier versions yet. Ink saves drafts as you write over time.
      </p>
    );
  }

  if (loading && versions.length === 0) return <EchoesSkeleton />;

  if (failed && versions.length === 0) {
    return (
      <p role="alert" className="m-0 px-6 py-5 leading-[1.5] text-ink-muted">
        Couldn’t load history right now.{" "}
        <button type="button" onClick={() => setReloadNonce((n) => n + 1)} className={linkClass}>
          Try again
        </button>
      </p>
    );
  }

  if (versions.length === 0) {
    return (
      <p className="m-0 px-6 py-5 leading-[1.5] text-ink-muted">
        No earlier versions yet. Ink saves drafts as you write over time.
      </p>
    );
  }

  return (
    <div className="divide-y divide-line">
      {entries.map(({ version, time, diff }) => {
        const askingWhole = confirmVersionId === version.id;
        const busy = restoringId === version.id;
        const titleKey = `${version.id}:title`;
        const titlePicked = pickedKey === titleKey;
        const hasChanges = Boolean(diff.titleChange) || diff.blocks.length > 0;

        return (
          <section key={version.id} aria-label={`Saved ${time.primary}`} className="px-5 py-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium text-ink">{time.primary}</div>
                {time.detail && <div className="truncate text-[12px] text-ink-muted">{time.detail}</div>}
              </div>
              {!askingWhole && (
                <button
                  type="button"
                  ref={(el) => {
                    if (el) restoreBtnRefs.current.set(version.id, el);
                    else restoreBtnRefs.current.delete(version.id);
                  }}
                  onClick={() => {
                    setConfirmVersionId(version.id);
                    setPickedKey(null);
                  }}
                  aria-label={`Restore whole version from ${time.primary}`}
                  title="Restore this whole version"
                  className={`touch-44 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink motion-reduce:transition-none ${focus}`}
                >
                  <HistoryIcon size={16} />
                </button>
              )}
            </div>

            {askingWhole && (
              <div className="mb-3 rounded-md border border-line-strong bg-surface px-3 py-2.5 text-[13px]">
                <p className="m-0 mb-2 text-ink">Restore this whole version? Your current draft stays saved.</p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void restoreWhole(version.id)}
                    className={`touch-44 min-h-[34px] cursor-pointer rounded-md border-0 bg-accent px-2.5 py-1 text-[13px] font-medium text-on-ink transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none ${focus}`}
                  >
                    {busy ? "Restoring…" : "Restore whole piece"}
                  </button>
                  <button
                    ref={cancelConfirmRef}
                    type="button"
                    disabled={busy}
                    onClick={() => dismissConfirm(version.id)}
                    className={`touch-44 min-h-[34px] cursor-pointer rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[13px] text-ink-muted transition-colors duration-150 hover:text-ink disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none ${focus}`}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {!hasChanges && <p className="m-0 text-[13px] text-ink-muted">Matches the newer draft.</p>}

            {diff.titleChange && (
              <div
                className={`-mx-2 mb-2 rounded-md border px-2.5 py-2 transition-colors duration-150 motion-reduce:transition-none ${
                  titlePicked ? "border-line-strong bg-surface" : "border-transparent hover:bg-row-hover"
                }`}
              >
                <button
                  type="button"
                  aria-expanded={titlePicked}
                  onClick={() => {
                    setPickedKey((cur) => (cur === titleKey ? null : titleKey));
                    setConfirmVersionId(null);
                  }}
                  className={`w-full cursor-pointer border-0 bg-transparent p-0 text-left ${focus}`}
                >
                  <span className="mb-1 block text-[12px] font-medium tracking-[0.06em] text-ink-muted uppercase">Title</span>
                  <span className="block break-words font-serif text-[15px] leading-[1.5] text-ink">
                    <DiffRuns ops={diff.titleChange.ops} />
                  </span>
                </button>
                {titlePicked && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2.5 border-t border-line pt-2">
                    <button
                      type="button"
                      onClick={() => bringTitleBack(diff.titleChange!.oldTitle)}
                      className={`touch-44 min-h-[34px] cursor-pointer rounded-md border-0 bg-accent px-2.5 py-1 text-[13px] font-medium text-on-ink transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none ${focus}`}
                    >
                      Bring title back
                    </button>
                    {diff.titleChange.oldTitle && (
                      <button
                        type="button"
                        onClick={() => void copyText(diff.titleChange!.oldTitle!, "Earlier title copied")}
                        className={`touch-44 min-h-[34px] cursor-pointer rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[13px] text-ink transition-colors duration-150 hover:bg-surface-hover motion-reduce:transition-none ${focus}`}
                      >
                        Copy old title
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {diff.blocks.length > 0 && (
              <div className="flex flex-col gap-2">
                {diff.blocks.map((block) => {
                  const key = `${version.id}:${block.key}`;
                  const picked = pickedKey === key;
                  return (
                    <div
                      key={key}
                      className={`-mx-2 rounded-md border px-2.5 py-2 transition-colors duration-150 motion-reduce:transition-none ${
                        picked ? "border-line-strong bg-surface" : "border-transparent hover:bg-row-hover"
                      }`}
                    >
                      <button
                        type="button"
                        aria-expanded={picked}
                        onClick={() => {
                          setPickedKey((cur) => (cur === key ? null : key));
                          setConfirmVersionId(null);
                        }}
                        className={`w-full cursor-pointer break-words border-0 bg-transparent p-0 text-left font-serif text-[15px] leading-[1.58] whitespace-pre-line text-ink ${focus}`}
                      >
                        <DiffRuns ops={block.ops} />
                      </button>
                      {picked && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2.5 border-t border-line pt-2">
                          {block.oldNode && block.oldText && (
                            <button
                              type="button"
                              onClick={() => bringPartBack(block)}
                              className={`touch-44 min-h-[34px] cursor-pointer rounded-md border-0 bg-accent px-2.5 py-1 text-[13px] font-medium text-on-ink transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none ${focus}`}
                            >
                              Bring this part back
                            </button>
                          )}
                          {(block.oldText || block.newText) && (
                            <button
                              type="button"
                              onClick={() => void copyText(block.oldText || block.newText, "Earlier words copied")}
                              className={`touch-44 min-h-[34px] cursor-pointer rounded-md border border-line-strong bg-surface px-2.5 py-1 text-[13px] text-ink transition-colors duration-150 hover:bg-surface-hover motion-reduce:transition-none ${focus}`}
                            >
                              Copy old words
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
