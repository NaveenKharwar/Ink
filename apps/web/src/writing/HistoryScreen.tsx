import { docToPlainText, fromBase64, toBase64, type PieceVersion, type VersionReason } from "@ink/schemas";
import * as Popover from "@radix-ui/react-popover";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { countWords } from "../editor/counts";
import { pieces } from "../lib/api";
import { getCachedPdf } from "../lib/pdfCache";
import { usePicture } from "../lib/pictures";
import type { HistoryVersionParam, HistoryViewMode } from "../lib/route";
import { useNearScreen } from "../lib/useNearScreen";
import {
  buildFullPaperDiff,
  diffStudyBlocks,
  extractBlocks,
  formatVersionTime,
  summarizeVersionDiff,
  type ChangedBlock,
  type DiffOp,
  type PaperBlockDiff,
  type PieceBridge,
  type StudyBlockDiff
} from "../lib/versionDiff";
import { Button } from "../ui/Button";
import { Calendar } from "../ui/Calendar";
import { FadeScroll } from "../ui/FadeScroll";
import { Loader } from "../ui/Loader";
import { SegmentedControl } from "../ui/SegmentedControl";
import { EchoesSkeleton } from "../ui/Skeleton";
import { DocumentIcon } from "./icons";
import { createPdfThumbnail } from "./PdfPreview";
import { PdfTileThumbnail } from "./PdfTileThumbnail";
import type { PdfThumbnailCache } from "./pdfThumbnails";
import { RoughSheetThumbnail } from "./RoughSheetThumbnail";

type Props = {
  pieceId: string;
  userId: string;
  pdfThumbnails: PdfThumbnailCache;
  exists: boolean;
  wide: boolean;
  saveTick: number;
  pieceBridge: PieceBridge | null;
  suspended?: boolean;
  versionParam?: HistoryVersionParam;
  viewMode?: HistoryViewMode;
  onVersionChange?: (version: HistoryVersionParam) => void;
  onViewChange?: (mode: HistoryViewMode) => void;
  onExit: () => void;
  onQuietNote: (text: string) => void;
};

const focus = "focus-ring";

const REASON_LABEL: Partial<Record<VersionReason, string>> = {
  finished: "Finished",
  pre_restore: "Before restore",
  large_delete: "Large edit"
};

const READING_MODES = [
  { value: "changes", label: "Changes" },
  { value: "clean", label: "Clean" }
] as const;

function StepIcon({ dir }: { dir: "earlier" | "later" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dir === "earlier" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="18" rx="2.5" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

function ChevronDownIcon({ open }: { open: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`text-ink-muted transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function RestoreIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function formatClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatDayHeading(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1).toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric"
  });
}

function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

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

function HistoryPicture({ id }: { id: string | null }) {
  const url = usePicture(id);
  if (url && url !== "failed") {
    return (
      <figure className="m-0">
        <img src={url} alt="" draggable={false} className="block h-auto w-full rounded-md" />
      </figure>
    );
  }
  return (
    <div className="flex h-36 items-center justify-center rounded-md bg-ground font-sans text-[13px] text-ink-muted">
      {url === "failed" ? "This picture couldn’t be loaded." : <Loader delayMs={300} label="Loading the picture" />}
    </div>
  );
}

const historyPdfPreviews = new Map<string, string>();
const HISTORY_PDF_PREVIEW_LIMIT = 24;

export function clearHistoryPdfPreviews() {
  historyPdfPreviews.clear();
}

function HistoryPdfPagePreview({
  userId,
  documentId,
  pdfThumbnails
}: {
  userId: string;
  documentId: string;
  pdfThumbnails: PdfThumbnailCache;
}) {
  const cacheKey = `${userId}:${documentId}`;
  const host = useRef<HTMLDivElement>(null);
  const near = useNearScreen(host);
  const [source, setSource] = useState<string | null>(() => historyPdfPreviews.get(cacheKey) ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const cached = historyPdfPreviews.get(cacheKey);
    if (cached) {
      setSource(cached);
      return;
    }
    if (!near) return;
    const controller = new AbortController();
    let active = true;
    void getCachedPdf(userId, documentId, controller.signal)
      .then((file) => createPdfThumbnail(file, controller.signal, 960))
      .then((dataUrl) => {
        if (!active) return;
        historyPdfPreviews.delete(cacheKey);
        historyPdfPreviews.set(cacheKey, dataUrl);
        if (historyPdfPreviews.size > HISTORY_PDF_PREVIEW_LIMIT) {
          const oldest = historyPdfPreviews.keys().next();
          if (!oldest.done) historyPdfPreviews.delete(oldest.value);
        }
        setSource(dataUrl);
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setFailed(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [cacheKey, userId, documentId, near]);

  if (source) {
    return (
      <div ref={host} className="flex max-h-[340px] justify-center overflow-hidden bg-ground p-3">
        <img
          src={source}
          alt=""
          draggable={false}
          className="block max-h-[316px] w-auto max-w-full rounded-sm bg-surface object-contain shadow-sm"
        />
      </div>
    );
  }

  return (
    <div ref={host} className="flex h-44 items-center justify-center bg-ground p-3">
      {failed ? (
        <span className="block h-28 w-22 overflow-hidden rounded border border-line bg-surface">
          <PdfTileThumbnail cache={pdfThumbnails} id={documentId} compact />
        </span>
      ) : (
        <Loader delayMs={250} label="Loading PDF preview" />
      )}
    </div>
  );
}

function renderSemanticNode(
  nodeType: string,
  level: number | undefined,
  content: ReactNode,
  key: string,
  text?: string,
  pictureId?: string | null
) {
  if (nodeType === "horizontalRule") return <hr key={key} />;
  if (nodeType === "picture") {
    return <HistoryPicture key={key} id={pictureId ?? null} />;
  }
  if (nodeType === "heading") {
    if (level === 1) return <h1 key={key} className="break-words">{content}</h1>;
    if (level === 2) return <h2 key={key} className="break-words">{content}</h2>;
    return <h3 key={key} className="break-words">{content}</h3>;
  }
  if (nodeType === "blockquote") {
    return <blockquote key={key} className="break-words">{content}</blockquote>;
  }
  if (nodeType === "codeBlock") {
    return (
      <pre key={key} className="overflow-x-auto rounded-md bg-surface-hover px-3.5 py-2.5 font-mono text-[13.5px] leading-[1.6] whitespace-pre-wrap text-ink">
        <code>{content}</code>
      </pre>
    );
  }
  if (nodeType === "bulletList" || nodeType === "orderedList") {
    const items = typeof text === "string" ? text.split("\n").filter(Boolean) : [];
    const ListTag = nodeType === "orderedList" ? "ol" : "ul";
    return items.length > 0 ? (
      <ListTag key={key} className="break-words">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ListTag>
    ) : (
      <ListTag key={key} className="break-words">
        <li>{content}</li>
      </ListTag>
    );
  }
  const hasText = typeof text === "string" ? text.trim().length > 0 : true;
  return (
    <p key={key} className={`break-words ${hasText ? "has-text" : ""}`}>
      {content}
    </p>
  );
}

function renderPlainBlock(block: { key: string; nodeType: string; level?: number; text: string; pictureId?: string | null }) {
  return renderSemanticNode(block.nodeType, block.level, block.text, block.key, block.text, block.pictureId);
}

// Full-page visual history mode inspired by WordPress revisions, tailored to Ink's calm paper
// and flat right-hand Timeline column. Leaves Echoes untouched and lets writers scrub through
// earlier versions, restore a whole version, or click any changed block to bring back one part.
export function HistoryScreen({
  pieceId,
  userId,
  pdfThumbnails,
  exists,
  wide,
  saveTick,
  pieceBridge,
  suspended = false,
  versionParam = null,
  viewMode = "changes",
  onVersionChange,
  onViewChange,
  onExit,
  onQuietNote
}: Props) {
  const [rawVersions, setRawVersions] = useState<PieceVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const [localShowChanges, setLocalShowChanges] = useState(true);
  const selectedId = onVersionChange ? (versionParam === "live" ? "__live__" : versionParam) : localSelectedId;
  const showChanges = onViewChange ? viewMode === "changes" : localShowChanges;
  const setSelectedId = useCallback(
    (next: string | null) => {
      if (onVersionChange) {
        if (next === "__live__") onVersionChange("live");
        else if (next && next === rawVersions[0]?.id) onVersionChange(null);
        else onVersionChange(next);
      } else {
        setLocalSelectedId(next);
      }
    },
    [onVersionChange, rawVersions]
  );
  const setShowChanges = useCallback(
    (changes: boolean) => {
      if (onViewChange) onViewChange(changes ? "changes" : "clean");
      else setLocalShowChanges(changes);
    },
    [onViewChange]
  );
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [confirmWhole, setConfirmWhole] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [pickerDayKey, setPickerDayKey] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [localToast, setLocalToast] = useState<string | null>(null);
  const [liveTick, setLiveTick] = useState(0);

  const exitBtnRef = useRef<HTMLButtonElement>(null);
  const restoreBtnRef = useRef<HTMLButtonElement>(null);
  const cancelConfirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    requestAnimationFrame(() => exitBtnRef.current?.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    if (!localToast) return;
    const timer = window.setTimeout(() => setLocalToast(null), 2600);
    return () => window.clearTimeout(timer);
  }, [localToast]);

  useEffect(() => {
    if (!confirmWhole) return;
    const frame = requestAnimationFrame(() => cancelConfirmRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [confirmWhole]);

  useEffect(() => {
    if (suspended) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      if (calendarOpen) {
        setCalendarOpen(false);
      } else if (confirmWhole) {
        setConfirmWhole(false);
        requestAnimationFrame(() => restoreBtnRef.current?.focus({ preventScroll: true }));
      } else if (pickedKey) {
        setPickedKey(null);
      } else {
        onExit();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [suspended, calendarOpen, confirmWhole, pickedKey, onExit]);

  useEffect(() => {
    if (!pieceBridge) return;
    return pieceBridge.subscribe(() => setLiveTick((n) => n + 1));
  }, [pieceBridge]);

  useEffect(() => {
    if (!exists) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading((prev) => prev || rawVersions.length === 0);
    setFailed(false);
    pieces
      .versions(pieceId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setRawVersions(res.items);
        if (!onVersionChange) {
          setLocalSelectedId((cur) => (cur && res.items.some((v) => v.id === cur) ? cur : (res.items[0]?.id ?? null)));
        }
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFailed(true);
        setLoading(false);
      });
    return () => controller.abort();
  }, [pieceId, exists, saveTick, reloadNonce, onVersionChange]);

  const live = useMemo(() => {
    void liveTick;
    return pieceBridge?.snapshot() ?? null;
  }, [pieceBridge, liveTick]);

  // Keep every saved version visible in the Timeline so Finished / earlier baselines never vanish
  // when they match the live draft.
  const versions = rawVersions;
  const LIVE_ID = "__live__";
  const viewingLive = Boolean(live && rawVersions.length > 0 && selectedId === LIVE_ID);

  // Versions arrive newest-first. Chronological scrubber runs oldest (0) -> newest (length - 1).
  const selectedIndex = useMemo(() => {
    if (!versions.length) return -1;
    if (viewingLive) return 0;
    const idx = selectedId ? versions.findIndex((v) => v.id === selectedId) : 0;
    return idx === -1 ? 0 : idx;
  }, [versions, selectedId, viewingLive]);

  const selected = selectedIndex >= 0 ? versions[selectedIndex]! : null;
  const scrubberMax = Math.max(0, versions.length - 1);
  const scrubberValue = selectedIndex >= 0 ? scrubberMax - selectedIndex : 0;

  const selectByIndex = useCallback(
    (index: number) => {
      const clamped = Math.min(Math.max(0, index), versions.length - 1);
      const next = versions[clamped];
      if (!next) return;
      setSelectedId(next.id);
      setPickedKey(null);
      setConfirmWhole(false);
    },
    [versions]
  );

  const selectedTime = useMemo(() => (selected ? formatVersionTime(selected.createdAt) : null), [selected]);

  // Map local YYYY-MM-DD -> version indices on that day (versions arrive newest-first),
  // plus the sorted unique months that actually contain saved versions.
  const calendarData = useMemo(() => {
    const firstIndexByDay = new Map<string, number>();
    const indicesByDay = new Map<string, number[]>();
    const countByDay = new Map<string, number>();
    const editDates: Date[] = [];
    const monthMap = new Map<string, Date>();
    for (let i = 0; i < versions.length; i++) {
      const date = new Date(versions[i]!.createdAt);
      const key = localDayKey(date);
      countByDay.set(key, (countByDay.get(key) ?? 0) + 1);
      const list = indicesByDay.get(key);
      if (list) {
        list.push(i);
      } else {
        indicesByDay.set(key, [i]);
      }
      if (!firstIndexByDay.has(key)) {
        firstIndexByDay.set(key, i);
        editDates.push(new Date(date.getFullYear(), date.getMonth(), date.getDate()));
      }
      const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      if (!monthMap.has(monthKey)) {
        monthMap.set(monthKey, new Date(date.getFullYear(), date.getMonth(), 1));
      }
    }
    const editMonths = [...monthMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, d]) => d);
    return { firstIndexByDay, indicesByDay, countByDay, editDates, editMonths };
  }, [versions]);

  const selectedDate = useMemo(() => {
    if (!selected) return undefined;
    const d = new Date(selected.createdAt);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }, [selected]);

  const [displayedMonth, setDisplayedMonth] = useState<Date | undefined>(undefined);

  const handleMonthChange = useCallback(
    (next: Date) => {
      const { editMonths } = calendarData;
      if (editMonths.length === 0) return;
      const curTime = (displayedMonth ?? next).getTime();
      const targetTime = next.getTime();
      if (targetTime > curTime) {
        const forward = editMonths.find((m) => m.getTime() > curTime);
        if (forward) setDisplayedMonth(forward);
      } else if (targetTime < curTime) {
        const backward = [...editMonths].reverse().find((m) => m.getTime() < curTime);
        if (backward) setDisplayedMonth(backward);
      }
    },
    [calendarData, displayedMonth]
  );

  const selectedDayKey = selectedDate ? localDayKey(selectedDate) : null;
  const selectedDayCount = selectedDayKey ? (calendarData.countByDay.get(selectedDayKey) ?? 0) : 0;

  const paperDiff = useMemo(() => {
    if (!selected) return null;
    if (viewingLive && live) {
      return buildFullPaperDiff(
        { title: selected.title, content: selected.content },
        { title: live.title, content: live.content }
      );
    }
    const prev = versions[selectedIndex + 1] ?? null;
    if (!prev) {
      return buildFullPaperDiff(
        { title: selected.title, content: selected.content },
        { title: selected.title, content: selected.content }
      );
    }
    return buildFullPaperDiff(
      { title: prev.title, content: prev.content },
      { title: selected.title, content: selected.content }
    );
  }, [selected, selectedIndex, versions, viewingLive, live]);

  const studyDiffs = useMemo(() => {
    if (!selected) return [];
    if (viewingLive && live) {
      return diffStudyBlocks(selected.studyBlocks ?? [], live.studyBlocks, {
        olderDoc: selected.content,
        newerDoc: live.content
      });
    }
    const prev = versions[selectedIndex + 1] ?? null;
    if (!prev) {
      return diffStudyBlocks(selected.studyBlocks ?? [], selected.studyBlocks ?? [], {
        olderDoc: selected.content,
        newerDoc: selected.content
      });
    }
    return diffStudyBlocks(prev.studyBlocks ?? [], selected.studyBlocks ?? [], {
      olderDoc: prev.content,
      newerDoc: selected.content
    });
  }, [selected, selectedIndex, versions, viewingLive, live]);

  const studyChangeCount = useMemo(
    () => studyDiffs.filter((b) => b.status !== "same").length,
    [studyDiffs]
  );

  const totalChangeCount = (paperDiff?.changeCount ?? 0) + studyChangeCount;

  const differsFromLive = useMemo(() => {
    if (!selected || !live || viewingLive) return false;
    return (
      buildFullPaperDiff(
        { title: selected.title, content: selected.content },
        { title: live.title, content: live.content }
      ).changeCount > 0 ||
      diffStudyBlocks(selected.studyBlocks ?? [], live.studyBlocks, {
        olderDoc: selected.content,
        newerDoc: live.content
      }).some((b) => b.status !== "same")
    );
  }, [selected, live, viewingLive]);

  const cleanSnapshotBlocks = useMemo(() => {
    const source = viewingLive && live ? live : selected;
    if (!source) return [];
    return extractBlocks(source.content).map((b, i) => ({
      key: `clean-${b.index}-${i}`,
      blockIndex: b.index,
      nodeType: b.node.type,
      level: typeof b.node.attrs?.level === "number" ? b.node.attrs.level : undefined,
      pictureId: b.node.type === "picture" && typeof b.node.attrs?.id === "string" ? b.node.attrs.id : null,
      text: b.text
    }));
  }, [selected, viewingLive, live]);

  const notify = useCallback(
    (message: string) => {
      setLocalToast(message);
      onQuietNote(message);
    },
    [onQuietNote]
  );

  const bringStudyPartBack = useCallback(
    async (block: StudyBlockDiff) => {
      if (!pieceBridge?.restoreStudyBlock) {
        notify("Couldn’t restore that part");
        return;
      }
      if (pieceBridge.restoreStudyBlock(block)) {
        setPickedKey(null);
        notify(block.kind === "pdf" ? "PDF brought back" : "Rough sheet brought back");
        setReloadNonce((n) => n + 1);
      } else {
        notify("Couldn’t restore that part");
      }
    },
    [pieceBridge, notify]
  );

  const renderStudyCard = useCallback(
    (block: StudyBlockDiff) => {
      const label = block.kind === "pdf" ? "PDF" : "Rough sheet";
      const changed = showChanges && block.status !== "same";
      const restorable = changed && (block.status === "removed" || block.status === "moved");
      const pickKey = `study-${block.id}`;
      const picked = pickedKey === pickKey;
      const rail =
        block.status === "added"
          ? "ink-rev-added"
          : block.status === "removed"
            ? "ink-rev-removed"
            : "ink-rev-edited";
      const badge =
        !changed
          ? null
          : block.status === "added"
            ? "Added"
            : block.status === "removed"
              ? "Removed"
              : "Moved";
      const sheetScene = block.kind === "sheet" ? (block.scene ?? live?.studyScenes?.[block.id]?.scene) : undefined;
      const sheetRevision = block.kind === "sheet" && !block.scene ? live?.studyScenes?.[block.id]?.revision : undefined;
      const card = (
        <article
          data-study-resource="true"
          aria-label={block.name}
          className="overflow-hidden rounded-lg border border-line-strong bg-surface font-sans text-ink"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              {block.kind === "pdf" && (
                <span aria-hidden="true" className="shrink-0 text-ink-muted">
                  <DocumentIcon size={15} />
                </span>
              )}
              <div className="min-w-0">
                <div className="truncate text-[13.5px] leading-5 font-medium text-ink">
                  {block.name}
                </div>
                {block.name.trim().toLowerCase() !== label.toLowerCase() && block.kind !== "pdf" && (
                  <div className="text-[12px] leading-4 text-ink-muted">{label}</div>
                )}
              </div>
            </div>
            {badge && (
              <span
                className={`shrink-0 text-[12px] font-medium ${
                  block.status === "removed"
                    ? "text-danger"
                    : block.status === "added"
                      ? "text-accent"
                      : "text-ink-muted"
                }`}
              >
                {badge}
              </span>
            )}
          </div>
          {block.kind === "pdf" && block.documentId && (
            <HistoryPdfPagePreview
              userId={userId}
              documentId={block.documentId}
              pdfThumbnails={pdfThumbnails}
            />
          )}
          {block.kind === "sheet" && sheetScene && (
            <RoughSheetThumbnail
              id={`${userId}:${block.id}`}
              scene={sheetScene}
              revision={sheetRevision}
              height={160}
            />
          )}
        </article>
      );

      if (!changed) {
        return (
          <div key={pickKey} className="my-5">
            {card}
          </div>
        );
      }

      if (!restorable) {
        return (
          <div
            key={pickKey}
            className={`ink-rev-block -ml-4 -mr-4 my-4 rounded-r-lg py-2 pr-4 pl-[13px] ${rail}`}
          >
            {card}
          </div>
        );
      }

      return (
        <div
          key={pickKey}
          className={`ink-rev-block -ml-4 -mr-4 my-4 rounded-r-lg py-2 pr-4 pl-[13px] transition-colors duration-150 motion-reduce:transition-none ${rail} ${
            picked ? "border-l-accent bg-row-hover/80" : "hover:bg-row-hover/55"
          }`}
        >
          <button
            type="button"
            aria-expanded={picked}
            onClick={() => {
              setPickedKey((cur) => (cur === pickKey ? null : pickKey));
              setConfirmWhole(false);
            }}
            className={`w-full cursor-pointer border-0 bg-transparent p-0 text-left ${focus}`}
          >
            {card}
          </button>
          {picked && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-line/70 pt-2">
              <button
                type="button"
                onClick={() => void bringStudyPartBack(block)}
                className={`touch-44 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1 text-[12.5px] font-medium text-accent transition-colors duration-150 hover:bg-accent-soft motion-reduce:transition-none ${focus}`}
              >
                <RestoreIcon />
                {block.status === "removed" ? "Restore part" : "Restore position"}
              </button>
            </div>
          )}
        </div>
      );
    },
    [showChanges, pickedKey, live?.studyScenes, pdfThumbnails, userId, bringStudyPartBack]
  );

  const interleaveWithStudy = useCallback(
    <T extends { blockIndex: number }>(
      blocks: T[],
      renderTextBlock: (block: T) => ReactNode,
      mode: "changes" | "clean"
    ): ReactNode[] => {
      const visibleStudy = mode === "changes" ? studyDiffs : studyDiffs.filter((b) => b.status !== "added");
      if (visibleStudy.length === 0) return blocks.map(renderTextBlock);

      const resolve = (b: StudyBlockDiff): number | undefined => {
        if (mode === "clean" || b.status === "removed") {
          if (b.oldBlockIndex !== undefined) return b.oldBlockIndex;
          return pieceBridge?.resolveStudyIndex?.(b.oldAnchor ?? b.newAnchor);
        }
        if (b.newBlockIndex !== undefined) return b.newBlockIndex;
        if (b.oldBlockIndex !== undefined) return b.oldBlockIndex;
        return pieceBridge?.resolveStudyIndex?.(b.newAnchor ?? b.oldAnchor);
      };

      const positioned = visibleStudy
        .map((block) => ({
          block,
          index: resolve(block),
          order: mode === "clean" || block.status === "removed" ? (block.oldOrder ?? block.newOrder) : (block.newOrder ?? block.oldOrder)
        }))
        .sort((a, b) => {
          const ai = a.index ?? Number.MAX_SAFE_INTEGER;
          const bi = b.index ?? Number.MAX_SAFE_INTEGER;
          if (ai !== bi) return ai - bi;
          const ao = a.order ?? Number.MAX_SAFE_INTEGER;
          const bo = b.order ?? Number.MAX_SAFE_INTEGER;
          if (ao !== bo) return ao - bo;
          return a.block.id.localeCompare(b.block.id);
        });

      const out: ReactNode[] = [];
      let cursor = 0;
      for (const block of blocks) {
        while (cursor < positioned.length) {
          const next = positioned[cursor]!;
          if (next.index !== undefined && next.index <= block.blockIndex) {
            out.push(renderStudyCard(next.block));
            cursor++;
          } else {
            break;
          }
        }
        out.push(renderTextBlock(block));
      }
      while (cursor < positioned.length) {
        out.push(renderStudyCard(positioned[cursor]!.block));
        cursor++;
      }
      return out;
    },
    [studyDiffs, pieceBridge, renderStudyCard]
  );

  const liveDraftMeta = useMemo(() => {
    const newest = rawVersions[0];
    if (!live || !newest) return null;
    const summary = summarizeVersionDiff(
      { title: newest.title, content: newest.content, studyBlocks: newest.studyBlocks },
      { title: live.title, content: live.content, studyBlocks: live.studyBlocks }
    );
    if (!summary) return null;
    return {
      summary,
      words: countWords(docToPlainText(live.content))
    };
  }, [live, rawVersions]);

  // Drop stale or unavailable ?version= values once versions (and live bridge, for `live`) settle.
  useEffect(() => {
    if (!onVersionChange || loading || failed || !rawVersions.length || !versionParam) return;
    if (versionParam === "live") {
      if (live && !liveDraftMeta) onVersionChange(null);
      return;
    }
    if (!rawVersions.some((v) => v.id === versionParam)) {
      onVersionChange(null);
    }
  }, [onVersionChange, loading, failed, rawVersions, versionParam, live, liveDraftMeta]);

  const versionMeta = useMemo(
    () =>
      versions.map((v) => {
        const rawIndex = rawVersions.findIndex((r) => r.id === v.id);
        const prev = rawIndex >= 0 ? rawVersions[rawIndex + 1] : undefined;
        return {
          version: v,
          time: formatVersionTime(v.createdAt),
          words: countWords(v.text),
          summary: prev
            ? summarizeVersionDiff(
                { title: prev.title, content: prev.content, studyBlocks: prev.studyBlocks },
                { title: v.title, content: v.content, studyBlocks: v.studyBlocks }
              )
            : "First saved version",
          reason: v.reason === "finished" || v.reason === "pre_restore" ? (REASON_LABEL[v.reason] ?? null) : null
        };
      }),
    [versions, rawVersions]
  );

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        notify(label);
      } catch {
        notify("Could not copy to clipboard");
      }
      setPickedKey(null);
    },
    [notify]
  );

  const bringPartBack = useCallback(
    async (block: ChangedBlock) => {
      if (!pieceBridge || !block.oldNode) {
        notify("Couldn’t restore that part");
        return;
      }
      if (pieceBridge.restoreBlock(block)) {
        setPickedKey(null);
        notify("Part brought back");
        setReloadNonce((n) => n + 1);
      } else {
        notify("Couldn’t restore that part");
      }
    },
    [pieceBridge, notify]
  );

  const bringTitleBack = useCallback(
    async (oldTitle: string | null) => {
      if (!pieceBridge) return;
      pieceBridge.restoreTitle(oldTitle);
      setPickedKey(null);
      notify("Earlier title brought back");
      setReloadNonce((n) => n + 1);
    },
    [pieceBridge, notify]
  );

  const restoreWhole = useCallback(async () => {
    if (!selected || !pieceBridge || restoring) return;
    setRestoring(true);
    try {
      await pieceBridge.flush();
      const vector = toBase64(pieceBridge.snapshot().stateVector);
      const outcome = await pieces.restoreVersion(pieceId, selected.id, vector);
      pieceBridge.applyRemoteRestore(fromBase64(outcome.update), fromBase64(outcome.stateVector));
      setConfirmWhole(false);
      setPickedKey(null);
      onQuietNote("Earlier version restored");
      onExit();
    } catch {
      notify("Couldn’t restore that version");
    } finally {
      setRestoring(false);
    }
  }, [selected, pieceBridge, restoring, pieceId, onQuietNote, onExit, notify]);

  const canRestoreWhole = Boolean(selected && differsFromLive && !restoring);

  const stepButton = "touch-44 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-ink/75 transition-colors duration-150 hover:bg-row-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent motion-reduce:transition-none";
  const scrubberFill = scrubberMax > 0 ? (scrubberValue / scrubberMax) * 100 : 100;

  const scrubberTrack = versions.length > 1 && selectedTime && (
    <>
      <button
        type="button"
        aria-label="Earlier version"
        title="Earlier version"
        disabled={selectedIndex >= versions.length - 1}
        onClick={() => selectByIndex(selectedIndex + 1)}
        className={`${stepButton} ${focus}`}
      >
        <StepIcon dir="earlier" />
      </button>
      <div className={`relative flex items-center ${wide ? "w-[280px] shrink-0" : "min-w-0 flex-1 max-w-[220px]"}`}>
        {versions.length <= 15 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-3 left-3 flex -translate-y-1/2 items-center justify-between"
          >
            {versions.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 w-1.5 rounded-full transition-colors duration-150 motion-reduce:transition-none ${
                  i <= scrubberValue ? "bg-accent" : "bg-line-strong"
                }`}
              />
            ))}
          </div>
        )}
        <input
          type="range"
          min={0}
          max={scrubberMax}
          step={1}
          value={scrubberValue}
          onChange={(e) => selectByIndex(scrubberMax - Number(e.target.value))}
          aria-label="Choose a saved version, oldest on the left"
          aria-valuetext={`${selectedTime.detail || selectedTime.primary}, version ${scrubberValue + 1} of ${versions.length}`}
          style={{ ["--fill" as string]: `${scrubberFill}%` }}
          className={`ink-history-range w-full ${focus}`}
        />
      </div>
      <button
        type="button"
        aria-label="Later version"
        title="Later version"
        disabled={selectedIndex <= 0}
        onClick={() => selectByIndex(selectedIndex - 1)}
        className={`${stepButton} ${focus}`}
      >
        <StepIcon dir="later" />
      </button>
    </>
  );

  const versionStamp = versions.length > 0 && selectedTime && (
    <Popover.Root
      open={calendarOpen}
      onOpenChange={(open) => {
        setCalendarOpen(open);
        if (open && selectedDate) {
          setDisplayedMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1));
          setPickerDayKey(null);
        }
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`Jump to a date and time. Currently viewing ${selectedTime.detail || selectedTime.primary}`}
          className={`flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface-hover px-3 py-1 text-[12.5px] font-medium whitespace-nowrap text-ink tabular-nums transition-colors duration-150 hover:border-line-strong hover:bg-row-hover motion-reduce:transition-none ${focus}`}
        >
          <CalendarIcon />
          <span>{selectedTime.detail || selectedTime.primary}</span>
          <ChevronDownIcon open={calendarOpen} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align={wide ? "start" : "end"}
          sideOffset={8}
          collisionPadding={12}
          className="z-50 w-[min(278px,calc(100vw-24px))] rounded-2xl border border-line bg-surface p-3.5 shadow-[var(--shadow-menu)]"
        >
          {pickerDayKey ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 border-b border-line pb-2">
                <button
                  type="button"
                  onClick={() => setPickerDayKey(null)}
                  aria-label="Back to calendar"
                  className={`flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink motion-reduce:transition-none ${focus}`}
                >
                  <StepIcon dir="earlier" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-medium text-ink">{formatDayHeading(pickerDayKey)}</div>
                  <div className="text-[11.5px] text-ink-muted">Choose a time</div>
                </div>
              </div>
              <ul className="m-0 flex max-h-[240px] list-none flex-col gap-0.5 overflow-y-auto p-0">
                {(calendarData.indicesByDay.get(pickerDayKey) ?? []).map((idx) => {
                  const item = versionMeta[idx];
                  if (!item) return null;
                  const active = idx === selectedIndex;
                  return (
                    <li key={item.version.id}>
                      <button
                        type="button"
                        aria-current={active ? "true" : undefined}
                        onClick={() => {
                          selectByIndex(idx);
                          setCalendarOpen(false);
                          setPickerDayKey(null);
                        }}
                        className={`flex w-full cursor-pointer flex-col gap-0.5 rounded-xl border-0 px-3 py-2 text-left transition-colors duration-150 motion-reduce:transition-none ${
                          active
                            ? "bg-accent-soft text-ink"
                            : "bg-transparent text-ink hover:bg-row-hover"
                        } ${focus}`}
                      >
                        <div className="flex w-full items-baseline justify-between gap-2">
                          <span className={`text-[13px] tabular-nums ${active ? "font-medium text-accent" : "font-medium text-ink"}`}>
                            {formatClockTime(item.version.createdAt)}
                          </span>
                          <span className="shrink-0 text-[11.5px] text-ink-muted tabular-nums">
                            {item.words} {item.words === 1 ? "word" : "words"}
                          </span>
                        </div>
                        {(item.summary || item.reason) && (
                          <span className="truncate text-[12px] text-ink-muted">
                            {item.summary ?? item.reason}
                            {item.summary && item.reason ? ` · ${item.reason}` : ""}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <>
              <Calendar
                mode="single"
                required
                selected={selectedDate}
                month={displayedMonth ?? (selectedDate ? new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1) : undefined)}
                onMonthChange={handleMonthChange}
                startMonth={calendarData.editMonths[0]}
                endMonth={calendarData.editMonths[calendarData.editMonths.length - 1]}
                disabled={(date) => !calendarData.firstIndexByDay.has(localDayKey(date))}
                modifiers={{ hasEdits: calendarData.editDates }}
                modifiersClassNames={{
                  hasEdits:
                    "font-medium [&>button]:after:pointer-events-none [&>button]:after:absolute [&>button]:after:bottom-1 [&>button]:after:left-1/2 [&>button]:after:h-1 [&>button]:after:w-1 [&>button]:after:-translate-x-1/2 [&>button]:after:rounded-full [&>button]:after:bg-accent"
                }}
                onSelect={(date) => {
                  const key = date ? localDayKey(date) : selectedDate ? localDayKey(selectedDate) : null;
                  if (!key) {
                    setCalendarOpen(false);
                    return;
                  }
                  const dayIndices = calendarData.indicesByDay.get(key) ?? [];
                  if (dayIndices.length > 1) {
                    setPickerDayKey(key);
                    return;
                  }
                  if (dayIndices.length === 1) {
                    selectByIndex(dayIndices[0]!);
                  }
                  setCalendarOpen(false);
                }}
              />
              {selectedDayCount > 0 && selectedDayKey && (
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-2 text-[11.5px] text-ink-muted">
                  <span>
                    {selectedDayCount === 1
                      ? "1 version on this day"
                      : `${selectedDayCount} versions on this day`}
                  </span>
                  {selectedDayCount > 1 && (
                    <button
                      type="button"
                      onClick={() => setPickerDayKey(selectedDayKey)}
                      className={`cursor-pointer rounded-full border-0 bg-transparent px-2 py-0.5 text-[11.5px] font-medium text-accent transition-colors duration-150 hover:bg-accent-soft motion-reduce:transition-none ${focus}`}
                    >
                      View times →
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );

  const mobileScrubberControl = versions.length > 0 && selectedTime && (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      {scrubberTrack}
      <div className="ml-1.5 flex shrink-0 items-center">{versionStamp}</div>
    </div>
  );

  const renderDiffBlock = (block: PaperBlockDiff) => {
    if (block.status === "same") {
      return renderPlainBlock(block);
    }
    const { change } = block;
    const picked = pickedKey === block.key;
    const frameClass =
      block.status === "added"
        ? "ink-rev-added"
        : block.status === "removed"
          ? "ink-rev-removed"
          : "ink-rev-edited";
    const statusBadge =
      block.status === "added"
        ? "Added"
        : block.status === "removed"
          ? "Removed"
          : block.status === "moved"
            ? "Moved"
            : null;
    const statusColor =
      block.status === "removed"
        ? "text-danger"
        : block.status === "added"
          ? "text-accent"
          : "text-ink-muted";

    return (
      <div
        key={block.key}
        className={`ink-rev-block -ml-4 -mr-4 rounded-r-lg py-2 pr-4 pl-[13px] transition-colors duration-150 motion-reduce:transition-none ${frameClass} ${
          picked ? "border-l-accent bg-row-hover/80" : "hover:bg-row-hover/55"
        }`}
      >
        {statusBadge && (
          <div className="mb-1 flex justify-end">
            <span className={`font-sans text-[12px] font-medium ${statusColor}`}>{statusBadge}</span>
          </div>
        )}
        <button
          type="button"
          aria-expanded={picked}
          onClick={() => {
            setPickedKey((cur) => (cur === block.key ? null : block.key));
            setConfirmWhole(false);
          }}
          className={`w-full cursor-pointer border-0 bg-transparent p-0 text-left font-inherit text-inherit ${focus}`}
        >
          {renderSemanticNode(
            block.nodeType,
            block.level,
            <DiffRuns ops={change.ops} />,
            `${block.key}-inner`,
            undefined,
            block.pictureId ?? null
          )}
        </button>
        {picked && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-line/70 pt-2">
            {block.status !== "moved" && change.oldNode && change.oldText && (
              <button
                type="button"
                onClick={() => void bringPartBack(change)}
                className={`touch-44 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1 text-[12.5px] font-medium text-accent transition-colors duration-150 hover:bg-accent-soft motion-reduce:transition-none ${focus}`}
              >
                <RestoreIcon />
                Restore part
              </button>
            )}
            {(change.oldText || change.newText) && (
              <button
                type="button"
                onClick={() => void copyText(change.oldText || change.newText, "Copied")}
                className={`touch-44 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1 text-[12.5px] text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink motion-reduce:transition-none ${focus}`}
              >
                <CopyIcon />
                Copy
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Piece history"
      inert={suspended}
      className="ink-history-fade fixed inset-0 z-40 flex flex-col bg-ground text-ink"
    >
      {/* Top revision bar */}
      <header
        className={`shrink-0 items-center gap-3 border-b border-line bg-surface ${
          wide
            ? "grid h-14 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] px-5"
            : "flex h-[52px] justify-between px-3"
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <SegmentedControl
            label="Reading mode"
            value={showChanges ? "changes" : "clean"}
            options={READING_MODES}
            onChange={(mode) => {
              setShowChanges(mode === "changes");
              setPickedKey(null);
            }}
          />
          {localToast && !wide && (
            <span role="status" aria-live="polite" className="truncate text-[12.5px] font-medium text-accent">
              {localToast}
            </span>
          )}
          {wide && (
            <span className="flex min-w-0 items-center gap-1.5 truncate text-[12.5px] text-ink-muted">
              {localToast ? (
                <span role="status" aria-live="polite" className="font-medium text-accent">
                  {localToast}
                </span>
              ) : paperDiff ? (
                totalChangeCount === 0 ? (
                  viewingLive
                    ? "Matches latest version"
                    : selectedIndex === versions.length - 1
                      ? "First saved version"
                      : "No changes"
                ) : (
                  <>
                    <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                    <span className="truncate tabular-nums">
                      {totalChangeCount} {totalChangeCount === 1 ? "change" : "changes"}
                    </span>
                  </>
                )
              ) : (
                "History"
              )}
            </span>
          )}
        </div>

        {wide && (
          <div className="flex items-center justify-center gap-1.5 justify-self-center">
            {versions.length > 1 ? scrubberTrack : versionStamp}
          </div>
        )}

        <div className={`flex items-center gap-2 ${wide ? "min-w-0 justify-between pl-2" : "shrink-0"}`}>
          {wide ? (
            <div className="flex min-w-0 items-center gap-2">
              {versions.length > 1 && versionStamp}
              {versions.length > 1 && (
                <span className="shrink-0 text-[12px] whitespace-nowrap text-ink-muted tabular-nums">
                  {scrubberValue + 1} of {versions.length}
                </span>
              )}
            </div>
          ) : null}
          <div className="flex shrink-0 items-center gap-2">
            <Button
              ref={exitBtnRef}
              look="plain"
              onClick={onExit}
              className="touch-44 h-auto! min-h-9 px-3.5! py-1.5 text-[13px]"
            >
              Exit
            </Button>
            <Popover.Root
              open={confirmWhole && Boolean(selectedTime)}
              onOpenChange={(open) => {
                if (restoring) return;
                setConfirmWhole(open);
                if (open) setPickedKey(null);
                else requestAnimationFrame(() => restoreBtnRef.current?.focus({ preventScroll: true }));
              }}
            >
              <Popover.Trigger asChild>
                <Button
                  ref={restoreBtnRef}
                  look="main"
                  aria-label="Restore this version"
                  title={canRestoreWhole ? "Restore this whole version" : "This version already matches your current draft"}
                  disabled={!canRestoreWhole}
                  className="touch-44 h-auto! min-h-9 px-3.5! py-1.5 text-[13px] transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transition-none"
                >
                  Restore
                </Button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  sideOffset={8}
                  collisionPadding={12}
                  className="z-50 w-[min(304px,calc(100vw-24px))] rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-menu)]"
                >
                  <p className="m-0 text-[13.5px] leading-5 text-ink">
                    Restore the version from <span className="font-medium">{selectedTime?.detail || selectedTime?.primary}</span>? Your current draft stays saved.
                  </p>
                  <div className="mt-3.5 flex items-center justify-end gap-2">
                    <Button
                      ref={cancelConfirmRef}
                      look="plain"
                      disabled={restoring}
                      onClick={() => {
                        setConfirmWhole(false);
                        requestAnimationFrame(() => restoreBtnRef.current?.focus({ preventScroll: true }));
                      }}
                      className="touch-44 h-auto! min-h-[34px] px-3! py-1 text-[13px] disabled:opacity-60"
                    >
                      Cancel
                    </Button>
                    <Button
                      look="main"
                      busy={restoring}
                      onClick={() => void restoreWhole()}
                      className="touch-44 h-auto! min-h-[34px] px-3! py-1 text-[13px] transition-opacity duration-150 hover:opacity-90 disabled:opacity-60 motion-reduce:transition-none"
                    >
                      Restore
                    </Button>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>
      </header>

      {/* Mobile scrubber bar */}
      {!wide && versions.length > 0 && selectedTime && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-3.5 py-2">
          {mobileScrubberControl}
          <span className="shrink-0 text-[12px] text-ink-muted tabular-nums">
            {scrubberValue + 1} of {versions.length}
          </span>
        </div>
      )}

      {/* Screen-reader live announcement when scrubbing or stepping versions */}
      {selectedTime && versions.length > 0 && (
        <span className="sr-only" aria-live="polite">
          {`Showing version ${scrubberValue + 1} of ${versions.length}, ${selectedTime.detail || selectedTime.primary}`}
        </span>
      )}

      {/* Full centered reading paper + flat SideColumn Timeline on desktop */}
      <div className="relative flex min-h-0 flex-1 justify-center">
        <div
          className={`flex h-full flex-col bg-surface ${
            wide ? "w-[var(--paper-width)] border-x border-line" : "w-full"
          }`}
        >
          <FadeScroll className={`ink-editor style-${live?.style ?? "poem"} grow overscroll-y-contain`}>
            <div
              lang={live?.language === "en" || live?.language === "hi" ? live.language : undefined}
              className={`px-8 wide:px-[var(--page-gutter)] ${wide ? "py-12" : "py-8"}`}
            >
              <div className="mx-auto max-w-[640px]">
              {!exists ? (
                <p className="m-0 font-serif text-[16px] leading-[1.7] text-ink-muted">
                  No earlier versions yet. Ink saves drafts as you write over time.
                </p>
              ) : loading && rawVersions.length === 0 ? (
                <EchoesSkeleton />
              ) : failed && rawVersions.length === 0 ? (
                <p role="alert" className="m-0 font-serif text-[16px] leading-[1.7] text-ink-muted">
                  Couldn’t load history right now.{" "}
                  <button
                    type="button"
                    onClick={() => setReloadNonce((n) => n + 1)}
                    className={`cursor-pointer border-0 border-b border-dotted border-accent bg-transparent p-0 text-accent ${focus}`}
                  >
                    Try again
                  </button>
                </p>
              ) : versions.length === 0 || !selected || !paperDiff ? (
                <p className="m-0 font-serif text-[16px] leading-[1.7] text-ink-muted">
                  {rawVersions.length > 0
                    ? "No earlier differences yet. Your current draft matches every saved version."
                    : "No earlier versions yet. Ink saves drafts as you write over time."}
                </p>
              ) : (
                <>
                  {/* Piece title */}
                  {showChanges && paperDiff.title.status === "changed" && paperDiff.title.change ? (
                    <div
                      className={`ink-rev-block -ml-4 -mr-4 mb-5 rounded-r-lg py-2 pr-4 pl-[13px] ink-rev-edited transition-colors duration-150 motion-reduce:transition-none ${
                        pickedKey === "title" ? "border-l-accent bg-row-hover/80" : "hover:bg-row-hover/55"
                      }`}
                    >
                      <button
                        type="button"
                        aria-expanded={pickedKey === "title"}
                        onClick={() => {
                          setPickedKey((cur) => (cur === "title" ? null : "title"));
                          setConfirmWhole(false);
                        }}
                        className={`w-full cursor-pointer break-words border-0 bg-transparent p-0 text-left font-display text-[28px] leading-[1.25] font-normal text-ink wide:text-[32px] ${focus}`}
                      >
                        <DiffRuns ops={paperDiff.title.change.ops} />
                      </button>
                      {pickedKey === "title" && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-line/70 pt-2">
                          <button
                            type="button"
                            onClick={() => void bringTitleBack(paperDiff.title.change!.oldTitle)}
                            className={`touch-44 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1 text-[12.5px] font-medium text-accent transition-colors duration-150 hover:bg-accent-soft motion-reduce:transition-none ${focus}`}
                          >
                            <RestoreIcon />
                            Restore title
                          </button>
                          {paperDiff.title.change.oldTitle && (
                            <button
                              type="button"
                              onClick={() => void copyText(paperDiff.title.change!.oldTitle!, "Copied")}
                              className={`touch-44 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2 py-1 text-[12.5px] text-ink-muted transition-colors duration-150 hover:bg-row-hover hover:text-ink motion-reduce:transition-none ${focus}`}
                            >
                              <CopyIcon />
                              Copy
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : ((viewingLive && live ? live.title : selected.title) || paperDiff.title.text) ? (
                    <h1 className="m-0 mb-5 break-words font-display text-[28px] leading-[1.25] font-normal text-ink wide:text-[32px]">
                      {showChanges ? paperDiff.title.text : ((viewingLive && live ? live.title : selected.title) ?? "")}
                    </h1>
                  ) : null}

                  {/* Quiet cue when visual diffs are present */}
                  {showChanges && paperDiff.changeCount > 0 && (
                    <p className="m-0 mb-6 text-[13px] text-ink-muted">
                      Click any highlighted block to bring back just that part.
                    </p>
                  )}

                  {/* Full piece body — reuses Ink's exact .ProseMirror paper rules and places PDFs / Rough sheets inline */}
                  <div className="ProseMirror">
                    {showChanges
                      ? interleaveWithStudy(paperDiff.blocks, renderDiffBlock, "changes")
                      : interleaveWithStudy(cleanSnapshotBlocks, renderPlainBlock, "clean")}
                  </div>
                </>
              )}
              </div>
            </div>
          </FadeScroll>
        </div>

        {/* Flat right Timeline column on desktop — exact SideColumn aesthetic from All writing */}
        {wide && versions.length > 0 && (
          <aside
            aria-label="Saved versions timeline"
            className="fixed top-14 right-0 bottom-0 left-[calc(50vw+var(--paper-width)/2+var(--sheet-gap))] box-border flex flex-col overflow-hidden pt-5 pr-4 pb-5"
          >
            <div className="mb-3 flex shrink-0 items-baseline justify-between gap-2">
              <h2 className="m-0 text-[13px] font-medium text-ink-muted">Timeline</h2>
              <span className="text-[12px] text-ink-muted">
                {versions.length} {versions.length === 1 ? "version" : "versions"}
              </span>
            </div>
            <FadeScroll className="relative -mx-1 min-h-0 px-1">
              <ul className="m-0 list-none border-l border-line p-0">
                {liveDraftMeta && (
                  <li>
                    <button
                      type="button"
                      aria-current={viewingLive ? "true" : undefined}
                      onClick={() => {
                        setSelectedId(LIVE_ID);
                        setPickedKey(null);
                        setConfirmWhole(false);
                      }}
                      className={`touch-44 -ml-px box-border flex w-full cursor-pointer flex-col gap-0.5 rounded-r-md border-0 border-l-2 py-2.5 pr-3 pl-4 text-left transition-colors duration-150 motion-reduce:transition-none ${
                        viewingLive
                          ? "border-accent bg-row-hover text-ink"
                          : "border-transparent bg-transparent text-ink-muted hover:bg-row-hover/60 hover:text-ink"
                      } ${focus}`}
                    >
                      <span className={`flex items-center gap-1.5 truncate text-[13.5px] leading-5 ${viewingLive ? "font-medium text-ink" : "font-medium text-ink"}`}>
                        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                        Current draft
                      </span>
                      <span className="truncate text-[12px] leading-4 text-ink/80">
                        {liveDraftMeta.summary}
                      </span>
                      <span className="truncate text-[11.5px] leading-4 text-ink-muted">
                        {liveDraftMeta.words} {liveDraftMeta.words === 1 ? "word" : "words"}
                      </span>
                    </button>
                  </li>
                )}
                {versionMeta.map(({ version, time, words, summary, reason }, index) => {
                  const active = !viewingLive && index === selectedIndex;
                  return (
                    <li key={version.id}>
                      <button
                        type="button"
                        aria-current={active ? "true" : undefined}
                        onClick={() => selectByIndex(index)}
                        className={`touch-44 -ml-px box-border flex w-full cursor-pointer flex-col gap-0.5 rounded-r-md border-0 border-l-2 py-2.5 pr-3 pl-4 text-left transition-colors duration-150 motion-reduce:transition-none ${
                          active
                            ? "border-accent bg-row-hover text-ink"
                            : "border-transparent bg-transparent text-ink-muted hover:bg-row-hover/60 hover:text-ink"
                        } ${focus}`}
                      >
                        <span className={`truncate text-[13.5px] leading-5 ${active ? "font-medium text-ink" : ""}`}>
                          {time.primary}
                        </span>
                        {summary && (
                          <span className="truncate text-[12px] leading-4 text-ink/80">
                            {summary}
                          </span>
                        )}
                        <span className="truncate text-[11.5px] leading-4 text-ink-muted">
                          {words} {words === 1 ? "word" : "words"}
                          {reason ? ` · ${reason}` : ""}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </FadeScroll>
          </aside>
        )}
      </div>
    </div>
  );
}
