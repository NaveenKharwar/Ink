import type { CoverStyle } from "@ink/schemas";
import { applyBlockToYdoc, docToPlainText, parseStudyScene, studyDocument, studySheet, ydocToEditorDoc, ydocToMeta, EDITOR_FIELD, META_FIELD, STUDY_DOCUMENTS_FIELD, STUDY_SHEETS_FIELD, type DocumentItem, type StudyDocument, type StudySheet, type EditorDoc, type PieceStyle } from "@ink/schemas";
import Collaboration from "@tiptap/extension-collaboration";
import { getMarkRange } from "@tiptap/core";
import { Selection, TextSelection } from "@tiptap/pm/state";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import { countWords } from "../editor/counts";
import { setEditorStyle, writingExtensions } from "../editor/extensions";
import { Picture } from "../editor/picture";
import { findLiveBlockTarget, type PieceBridge } from "../lib/versionDiff";
import { useVisibleArea } from "../lib/visibleArea";
import { ConnectionsButton } from "./ConnectionsButton";
import { Cover } from "./Cover";
import { LinkCard } from "./LinkCard";
import { PicturePicker } from "./PicturePicker";
import { PictureView } from "./PictureView";
import { SlashMenu } from "./SlashMenu";
import { StyleCards } from "./StyleCards";
import type { OpenedPiece } from "../lib/openPiece";
import { clearOverlayState, closeOverlayLocation, overlayHistoryState, pushLocation, replaceLocation, replaceUrl, useLocation } from "../lib/location";
import { parsePieceQuery, pieceAddress, withPieceQuery } from "../lib/route";
import { Toolbar } from "./Toolbar";
import { TopBar } from "./TopBar";
import { ExitFocusIcon, NoteIcon } from "./icons";
import { usePictureAdder } from "./usePictureAdder";
import { usePieceMeta } from "./usePieceMeta";
import { usePieceSave } from "./usePieceSave";
import { FadeScroll } from "../ui/FadeScroll";
import { ResizeModeProvider } from "../ui/ResizeMode";
import { FinishedPrompt } from "./FinishedPrompt";
import { useFinishedPrompt } from "./useFinishedPrompt";
import { StudyPreview, type StudyPreviewLayout, type StudyResource } from "./StudyPreview";
import { compactStrokes } from "./markupTools";
import { studyAttachmentDeleted, studyEdits, studyEntries, studyLayout } from "@ink/schemas";
import { saveStudyEdit } from "./saveStudyEdit";
import { studyLayoutFor, studyMarksFor, studyScenesFor } from "./studyPersistence";
import { readStudyDrafts, storeStudyDraft, type StudyDraft } from "./studyDrafts";
import { StudyRecovery } from "./StudyRecovery";
import { bufferKey } from "../lib/buffer";
import { BlockHandle } from "./BlockHandle";
import { encodeStudyPosition, resolveStudyPosition, StudyWidgets, studyMoveMeta, studyWidgetKey } from "../editor/studyWidgets";

const FOCUS_SLIDE = "transition-[translate,opacity] duration-[360ms] ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none";
const FOCUS_COLLAPSE = "transition-[grid-template-rows,translate,opacity] duration-[360ms] ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none";

type Props = {
  pieceId: string;
  userId: string;
  /** A piece that already exists (loaded before this page is shown); none for a new piece. */
  opened: OpenedPiece | null;
  wide: boolean;
  defaultCoverStyle: CoverStyle;
  /** Where the piece lives: "Now", "Summer", "Monsoon 2025". */
  season: string;
  /** When the piece was written and last edited, as one line; null for a new page. */
  dates: string | null;
  showMenuButton: boolean;
  panelOpen: boolean;
  onPanelToggle: () => void;
  historyOpen?: boolean;
  onHistoryToggle?: () => void;
  onWritingChange?: (id: string | null) => void;
  onBridgeChange?: (bridge: PieceBridge | null) => void;
  onMenu: () => void;
  /** A short sentence about something that just happened ("Piece deleted"), shown in the top bar for a moment. */
  note: string | null;
  inFocus?: boolean;
  touring?: boolean;
  previewStyles?: boolean;
  onFocusChange?: (focus: boolean) => void;
};

const EDITOR_ATTRIBUTES = { role: "textbox", "aria-multiline": "true", "aria-label": "Your writing" };

// The page panel: where the piece lives, the writing itself, and the tool bar.
const studyMarksMeta = "study-marks";
const studyPreviewLayoutMeta = "study-preview-layout";

export function Page({ pieceId, userId, opened, wide, defaultCoverStyle, season, dates, showMenuButton, panelOpen, onPanelToggle, historyOpen = false, onHistoryToggle, onBridgeChange, onWritingChange, onMenu, note, inFocus = false, touring = false, previewStyles = false, onFocusChange }: Props) {
  const [studyPreview] = useState(() => {
    const preference = sessionStorage.getItem("ink-study-preview");
    if (preference !== null) return preference === "1";
    if (window.__INK_CONFIG__?.studySpaceEnabled === true) return true;
    const localHost = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
    return localHost && (import.meta.env.DEV || import.meta.env.VITE_STUDY_PREVIEW === "1");
  });
  const loc = useLocation();
  const pieceQuery = useMemo(() => parsePieceQuery(loc.search), [loc.search]);
  const [studyResources, setStudyResources] = useState<StudyResource[]>([]);
  const [studyHydrated, setStudyHydrated] = useState(false);
  const studyActive = studyPreview ? pieceQuery.study : null;
  const openStudy = useCallback((id: string, page = 1) => {
    const nextSearch = withPieceQuery(window.location.search, { study: id, page: page > 1 ? page : 1 });
    pushLocation(window.location.pathname + nextSearch, overlayHistoryState("study", id));
  }, []);
  const closeStudy = useCallback((id: string) => {
    const fallback = window.location.pathname + withPieceQuery(window.location.search, { study: null, page: 1 });
    closeOverlayLocation("study", fallback, id);
  }, []);
  const removeActiveStudy = useCallback((id: string) => {
    const fallback = window.location.pathname + withPieceQuery(window.location.search, { study: null, page: 1 });
    if (window.location.search !== withPieceQuery(window.location.search, { study: null, page: 1 })) {
      replaceLocation(fallback, clearOverlayState(window.history.state, "study"));
    }
    void id;
  }, []);
  const setStudyPage = useCallback((id: string, page: number) => {
    if (parsePieceQuery(window.location.search).study !== id) return;
    replaceUrl(window.location.pathname + withPieceQuery(window.location.search, { study: id, page }));
  }, []);
  // The piece is a Yjs document: it merges with what other devices write.
  // Loaded before the editor exists, so the editor starts from the piece and adds nothing on top.
  const [ydoc] = useState(() => {
    const doc = new Y.Doc();
    if (opened) Y.applyUpdate(doc, opened.state);
    // A new piece starts in English until the writer says otherwise.
    else doc.getMap(META_FIELD).set("language", "en");
    return doc;
  });
  // A new piece gets its address when it first has words; reloading then opens it with modes kept.
  const onStart = useCallback(() => replaceUrl(pieceAddress(pieceId) + window.location.search), [pieceId]);
  const save = usePieceSave(pieceId, userId, ydoc, { initial: opened ?? undefined, onStart });
  const [words, setWords] = useState(0);
  const finishing = useFinishedPrompt(pieceId, ydoc, { finished: opened?.finished ?? false, words, save: save.state });
  const { title, language, style: chosen, cover, setTitle, setLanguage, setStyle, setCover } = usePieceMeta(ydoc);
  useEffect(() => {
    if (!onBridgeChange) return;
    const bridge: PieceBridge = {
      snapshot: () => {
        const meta = ydocToMeta(ydoc);
        const resolveBlockIndex = (anchor: number[] | undefined): number | undefined => {
          if (!anchor?.length) return undefined;
          try {
            const position = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(Uint8Array.from(anchor)), ydoc);
            if (position?.type === ydoc.getXmlFragment(EDITOR_FIELD)) return position.index;
          } catch {
            return undefined;
          }
          return undefined;
        };
        const studyBlocks: import("@ink/schemas").VersionStudyBlock[] = [];
        for (const [id, raw] of ydoc.getMap(STUDY_DOCUMENTS_FIELD).entries()) {
          if (studyAttachmentDeleted(ydoc, id)) continue;
          const parsed = studyDocument.safeParse(raw);
          if (!parsed.success) continue;
          const laid = studyLayoutFor(ydoc, id, parsed.data);
          const blockIndex = resolveBlockIndex(laid.anchor);
          studyBlocks.push({
            id,
            kind: "pdf",
            name: laid.name,
            documentId: laid.id,
            bytes: laid.bytes,
            ...(blockIndex !== undefined ? { blockIndex } : {}),
            ...(laid.anchor ? { anchor: laid.anchor } : {}),
            ...(laid.order !== undefined ? { order: laid.order } : {})
          });
        }
        const studyScenes: Record<string, { scene: string; revision?: string }> = {};
        for (const [id, raw] of ydoc.getMap(STUDY_SHEETS_FIELD).entries()) {
          const parsed = studySheet.safeParse(raw);
          if (!parsed.success) continue;
          const scenes = studyScenesFor(ydoc, id, parsed.data);
          const latest = scenes.at(-1);
          if (latest) studyScenes[id] = { scene: latest.scene, revision: latest.id };
          if (studyAttachmentDeleted(ydoc, id)) continue;
          const laid = studyLayoutFor(ydoc, id, parsed.data);
          const blockIndex = resolveBlockIndex(laid.anchor);
          studyBlocks.push({
            id,
            kind: "sheet",
            name: laid.name,
            ...(latest?.scene && latest.scene.length <= 100_000 ? { scene: latest.scene } : {}),
            ...(blockIndex !== undefined ? { blockIndex } : {}),
            ...(laid.anchor ? { anchor: laid.anchor } : {}),
            ...(laid.order !== undefined ? { order: laid.order } : {})
          });
        }
        studyBlocks.sort((a, b) => a.id.localeCompare(b.id));
        return {
          title: meta.title,
          style: meta.style ?? "poem",
          language: meta.language,
          content: ydocToEditorDoc(ydoc),
          studyBlocks,
          studyScenes,
          stateVector: Y.encodeStateVector(ydoc)
        };
      },
      subscribe: (listener) => {
        const handler = () => listener();
        ydoc.on("update", handler);
        return () => ydoc.off("update", handler);
      },
      flush: () => save.flush(),
      applyRemoteRestore: (update, stateVector) => save.applyRemote(update, stateVector),
      restoreBlock: (block) => {
        if (!block.oldNode) return false;
        const target = findLiveBlockTarget(ydocToEditorDoc(ydoc), block);
        const applied = applyBlockToYdoc(ydoc, block.oldNode, target.index, target.mode);
        if (applied) {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              const editorEl = document.querySelector(".ProseMirror");
              const nodeEl = editorEl?.children[target.index] as HTMLElement | undefined;
              if (!nodeEl) return;
              const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              nodeEl.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
              if (!reduced && typeof nodeEl.animate === "function") {
                nodeEl.animate(
                  [
                    { backgroundColor: "color-mix(in srgb, var(--accent) 24%, transparent)" },
                    { backgroundColor: "color-mix(in srgb, var(--accent) 12%, transparent)", offset: 0.7 },
                    { backgroundColor: "transparent" }
                  ],
                  { duration: 1600, easing: "ease-out" }
                );
              }
            });
          });
        }
        return applied;
      },
      restoreTitle: (nextTitle) => setTitle(nextTitle),
      restoreStudyBlock: (block) => {
        const edits = studyEdits(ydoc);
        const docsMap = ydoc.getMap(STUDY_DOCUMENTS_FIELD);
        const sheetsMap = ydoc.getMap(STUDY_SHEETS_FIELD);
        const fragment = ydoc.getXmlFragment(EDITOR_FIELD);
        const freshAnchor = (() => {
          if (block.oldBlockIndex !== undefined) {
            const clamped = Math.min(Math.max(0, block.oldBlockIndex), fragment.length);
            return Array.from(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(fragment, clamped, -1)));
          }
          return block.oldAnchor;
        })();

        if (block.kind === "pdf") {
          if (!block.documentId) return false;
          const existing = docsMap.get(block.id);
          const base =
            existing && typeof existing === "object"
              ? (existing as Record<string, unknown>)
              : block.bytes
                ? { id: block.documentId, name: block.name, bytes: block.bytes }
                : null;
          if (!base) return false;
          const candidate = {
            ...base,
            id: block.documentId,
            name: block.name,
            ...(freshAnchor ? { anchor: freshAnchor } : {}),
            ...(block.oldOrder !== undefined ? { order: block.oldOrder } : {})
          };
          if (!studyDocument.safeParse(candidate).success) return false;
          ydoc.transact(() => {
            // Remove any duplicate attachment referencing the same PDF under a different attachment ID.
            for (const [otherId, otherRaw] of [...docsMap.entries()]) {
              if (otherId === block.id || !otherRaw || typeof otherRaw !== "object") continue;
              if ((otherRaw as Record<string, unknown>).id === block.documentId) {
                docsMap.delete(otherId);
                edits.set(`${otherId}/deleted/attachment`, { kind: "deleted", value: true });
              }
            }
            edits.delete(`${block.id}/deleted/attachment`);
            edits.delete(`${block.id}/layout/anchor`);
            edits.delete(`${block.id}/layout/order`);
            docsMap.set(block.id, candidate);
          });
          return true;
        }

        const existing = sheetsMap.get(block.id);
        const base = existing && typeof existing === "object" ? (existing as Record<string, unknown>) : {};
        ydoc.transact(() => {
          edits.delete(`${block.id}/deleted/attachment`);
          edits.delete(`${block.id}/layout/anchor`);
          edits.delete(`${block.id}/layout/order`);
          sheetsMap.set(block.id, {
            ...base,
            id: block.id,
            name: block.name,
            ...(freshAnchor ? { anchor: freshAnchor } : {}),
            ...(block.oldOrder !== undefined ? { order: block.oldOrder } : {})
          });
          if (block.scene && parseStudyScene(block.scene)) {
            const hasScene = [...edits.keys()].some((k) => k.startsWith(`${block.id}/scene/`));
            if (!hasScene) {
              edits.set(`${block.id}/scene/${crypto.randomUUID()}`, { kind: "scene", value: block.scene });
            }
          }
        });
        return true;
      },
      resolveStudyIndex: (anchor) => {
        if (!anchor?.length) return undefined;
        try {
          const position = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(Uint8Array.from(anchor)), ydoc);
          if (position?.type === ydoc.getXmlFragment(EDITOR_FIELD)) return position.index;
        } catch {
          // A damaged anchor falls back to the end of the piece.
        }
        return undefined;
      }
    };
    onBridgeChange(bridge);
    return () => onBridgeChange(null);
  }, [onBridgeChange, ydoc, save.flush, save.applyRemote, setTitle]);
  // Only existing pieces can have the legacy implicit Poem style.
  // A tour selection previews the real editor without changing shared document metadata.
  const [preview, setPreview] = useState<PieceStyle | null>(null);
  useEffect(() => {
    if (!previewStyles) setPreview(null);
  }, [previewStyles]);
  const needsStyle = !opened && chosen === null;
  const showEchoes = !needsStyle || touring;
  useLayoutEffect(() => {
    onWritingChange?.(needsStyle ? null : pieceId);
  }, [needsStyle, pieceId, onWritingChange]);
  const style = (previewStyles ? preview : null) ?? chosen ?? (opened ? "poem" : null);
  const [firstLine, setFirstLine] = useState("");
  const refresh = (doc: EditorDoc) => {
    const text = docToPlainText(doc);
    setWords(countWords(text));
    setFirstLine(openingLine(text));
  };

  // Pictures pasted or dropped into a Notes piece go to the picture adder (made after the editor).
  const onPictureFiles = useRef<(files: File[]) => void>(() => {});
  const editor = useEditor({
    extensions: [
      ...writingExtensions.map((extension) =>
        extension === Picture
          ? Picture.configure({ view: ReactNodeViewRenderer(PictureView), onFiles: (files) => onPictureFiles.current(files) })
          : extension
      ),
      ...(studyPreview ? [StudyWidgets] : []),
      Collaboration.configure({ document: ydoc })
    ],
    autofocus: !touring && opened ? "start" : false,
    editorProps: {
      attributes: EDITOR_ATTRIBUTES,
      // Handle Escape before the editor uses it to select the parent block.
      handleKeyDown(view, event) {
        if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
            touring || event.target !== view.dom) return false;
        if (inFocus) {
          onFocusChange?.(false);
          return true;
        }
        if (style !== "poem") return false;
        const button = view.dom.closest("main")?.querySelector<HTMLButtonElement>('[data-tour="styles"]');
        button?.focus();
        return !!button;
      },
      handleClickOn: (view, pos, _node, _nodePos, event) => {
        const target = event.target;
        if (!(target instanceof Element) || !target.closest("a[href]")) return false;
        const link = view.state.schema.marks.link;
        const range = link && getMarkRange(view.state.doc.resolve(pos), link);
        if (!range) return false;
        event.preventDefault();
        view.dispatch(
          view.state.tr.setSelection(
            range.to - range.from > 1
              ? TextSelection.create(view.state.doc, range.from + 1)
              : TextSelection.create(view.state.doc, range.from, range.to)
          )
        );
        view.focus();
        return true;
      }
    },
    onCreate: ({ editor: e }) => refresh(e.getJSON() as EditorDoc),
    onUpdate: ({ editor: e }) => refresh(e.getJSON() as EditorDoc)
  });

  const studyDocuments = ydoc.getMap(STUDY_DOCUMENTS_FIELD);
  const studySheets = ydoc.getMap(STUDY_SHEETS_FIELD);
  const [drafts, setDrafts] = useState<StudyDraft[]>([]);
  const [studyMessage, setStudyMessage] = useState<string>();
  const draftPiece = bufferKey(userId, pieceId);
  useEffect(() => {
    if (!studyPreview) return;
    let active = true;
    void readStudyDrafts(draftPiece).then((saved) => {
      if (active) setDrafts((current) => [...saved.filter((draft) => !current.some(({ id }) => id === draft.id)), ...current]);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [draftPiece, studyPreview]);

  const retainDraft = (name: string, contents: string, draftId: string = crypto.randomUUID()) => {
    const draft = { id: `${draftPiece}:${draftId}`, piece: draftPiece, name, contents };
    setDrafts((current) => [...current.filter(({ id }) => id !== draft.id), draft]);
    setStudyMessage("This edit can’t sync. Download a copy to keep it.");
    void storeStudyDraft(draft).catch(() => setStudyMessage("This device couldn’t store the draft. Download it before leaving."));
  };

  useEffect(() => {
    if (!studyPreview) return;
    let previous = new Set<string>();
    const restore = () => {
      const savedDocs = new Map<string, StudyDocument>();
      studyDocuments.forEach((value, id) => {
        if (studyAttachmentDeleted(ydoc, id)) return;
        const result = studyDocument.safeParse(value);
        if (result.success) savedDocs.set(id, studyLayoutFor(ydoc, id, result.data));
      });
      const savedSheets = new Map<string, StudySheet>();
      studySheets.forEach((value, id) => {
        if (studyAttachmentDeleted(ydoc, id)) return;
        const result = studySheet.safeParse(value);
        if (result.success) savedSheets.set(id, studyLayoutFor(ydoc, id, result.data));
      });
      const savedIds = new Set([...savedDocs.keys(), ...savedSheets.keys()]);
      const current = studyWidgetKey.getState(editor.state) ?? [];
      const doc = editor.state.doc;
      const anchored = new Map(current.map(({ id, pos }) => [id, pos]));
      const entries = [
        ...[...savedDocs].map(([id, file]) => ({ id, anchor: file.anchor, order: file.order })),
        ...[...savedSheets].map(([id, sheet]) => ({ id, anchor: sheet.anchor, order: sheet.order })),
      ];
      const durable = entries.map((entry) => ({
        id: entry.id,
        pos: resolveStudyPosition(ydoc, doc, entry.anchor) ?? anchored.get(entry.id) ?? doc.content.size,
        order: entry.order ?? Number.MAX_SAFE_INTEGER
      })).sort((a, b) => a.pos - b.pos || a.order - b.order || a.id.localeCompare(b.id));
      const atPosition = new Map<number, typeof durable>();
      for (const anchor of durable) {
        const group = atPosition.get(anchor.pos) ?? [];
        group.push(anchor);
        atPosition.set(anchor.pos, group);
      }
      const anchors = current.flatMap((anchor) => {
        if (!savedIds.has(anchor.id)) return previous.has(anchor.id) ? [] : [anchor];
        const next = atPosition.get(anchor.pos)?.shift();
        return next ? [next] : [];
      });
      for (const remaining of atPosition.values()) anchors.push(...remaining);
      if (anchors.length !== current.length || anchors.some(({ id, pos }, index) => id !== current[index]?.id || pos !== current[index]?.pos)) {
        editor.view.dispatch(editor.state.tr.setMeta(studyWidgetKey, anchors));
      }
      setStudyResources((current) => {
        const updated = current.flatMap((resource) => {
          const document = savedDocs.get(resource.id);
          if (document) return [{
            ...resource,
            documentId: document.id,
            name: document.name,
            strokes: studyMarksFor(ydoc, resource.id, document.strokes ?? []),
            alignment: document.alignment ?? resource.alignment,
            previewHeight: document.previewHeight ?? resource.previewHeight,
            previewWidth: document.previewWidth ?? resource.previewWidth,
          }];
          const sheet = savedSheets.get(resource.id);
          if (sheet) return [{
            ...resource,
            name: sheet.name,
            scenes: studyScenesFor(ydoc, resource.id, sheet),
            alignment: sheet.alignment ?? resource.alignment,
            previewHeight: sheet.previewHeight ?? resource.previewHeight,
            previewWidth: sheet.previewWidth ?? resource.previewWidth,
          }];
          return resource.documentId || resource.kind === "sheet" ? [] : [resource];
        });
        const present = new Set(updated.map(({ id }) => id));
        for (const [id, document] of savedDocs) {
          if (!present.has(id)) updated.push({
            id,
            documentId: document.id,
            name: document.name,
            kind: "pdf",
            strokes: studyMarksFor(ydoc, id, document.strokes ?? []),
            ...(document.alignment !== undefined ? { alignment: document.alignment } : {}),
            ...(document.previewHeight !== undefined ? { previewHeight: document.previewHeight } : {}),
            ...(document.previewWidth !== undefined ? { previewWidth: document.previewWidth } : {}),
          });
        }
        for (const [id, sheet] of savedSheets) {
          if (!present.has(id)) updated.push({
            id,
            name: sheet.name,
            kind: "sheet",
            strokes: [],
            scenes: studyScenesFor(ydoc, id, sheet),
            ...(sheet.alignment !== undefined ? { alignment: sheet.alignment } : {}),
            ...(sheet.previewHeight !== undefined ? { previewHeight: sheet.previewHeight } : {}),
            ...(sheet.previewWidth !== undefined ? { previewWidth: sheet.previewWidth } : {}),
          });
        }
        return updated;
      });
      setStudyHydrated(true);
      previous = savedIds;
    };
    restore();
    let mounted = true;
    const onChange = () => queueMicrotask(() => { if (mounted && !editor.isDestroyed) restore(); });
    const onAttachments = (_event: Y.YMapEvent<unknown>, transaction: Y.Transaction) => {
      if (transaction.origin !== studyMoveMeta && transaction.origin !== studyMarksMeta && transaction.origin !== studyPreviewLayoutMeta) onChange();
    };
    const onRemote = (_update: Uint8Array, _origin: unknown, _doc: Y.Doc, transaction: Y.Transaction) => {
      if (!transaction.local && _origin !== studyMarksMeta && _origin !== studyPreviewLayoutMeta && _origin !== studyMoveMeta) onChange();
    };
    const persistMove = ({ transaction }: { transaction: import("@tiptap/pm/state").Transaction }) => {
      if (!transaction.getMeta(studyMoveMeta)) return;
      const anchors = studyWidgetKey.getState(editor.state) ?? [];
      const counts = new Map<number, number>();
      const moves: { id: string; anchor: number[]; order: number }[] = [];
      for (const { id, pos } of anchors) {
        const parsed = studyDocuments.has(id) ? studyDocument.safeParse(studyDocuments.get(id)) : studySheet.safeParse(studySheets.get(id));
        if (!parsed.success) continue;
        const saved = studyLayoutFor(ydoc, id, parsed.data);
        const order = counts.get(pos) ?? 0;
        counts.set(pos, order + 1);
        const anchor = encodeStudyPosition(ydoc, editor.state.doc, pos);
        if (saved.order === order && saved.anchor?.length === anchor.length &&
          anchor.every((byte, index) => saved.anchor?.[index] === byte)) continue;
        moves.push({ id, anchor, order });
      }
      if (moves.length && !saveStudyEdit(ydoc, (replica) => {
        for (const { id, anchor, order } of moves) {
          studyEdits(replica).set(`${id}/layout/anchor`, { kind: "layout", value: { anchor } });
          studyEdits(replica).set(`${id}/layout/order`, { kind: "layout", value: { order } });
        }
      }, studyMoveMeta)) {
        setStudyMessage("This piece has reached its Study Space sync limit. The attachment stays in its saved position.");
        onChange();
      }
    };
    studyDocuments.observe(onAttachments);
    studySheets.observe(onAttachments);
    ydoc.on("update", onRemote);
    editor.on("transaction", persistMove);
    return () => {
      mounted = false;
      studyDocuments.unobserve(onAttachments);
      studySheets.unobserve(onAttachments);
      ydoc.off("update", onRemote);
      editor.off("transaction", persistMove);
    };
  }, [editor, studyDocuments, studySheets, studyPreview, ydoc]);

  const saveStudyMarks = (id: string, before: StudyResource["strokes"], after: StudyResource["strokes"]) => {
    const saved = studyDocument.safeParse(studyDocuments.get(id));
    if (!saved.success) return null;
    const added = compactStrokes(after.filter((stroke) => !stroke.markId));
    const remaining = new Set(after.map(({ markId }) => markId));
    const removed = before.flatMap(({ markId }) => markId && !remaining.has(markId) ? [markId] : []);
    if (!added.length && !removed.length) return before;
    const accepted = saveStudyEdit(ydoc, (replica) => {
      const edits = studyEdits(replica);
      let order = studyEntries(replica, id).reduce((max, { edit }) => edit.kind === "mark" ? Math.max(max, edit.order) : max, 0);
      for (const mark of removed) {
        if (mark.startsWith("legacy-")) edits.set(`${id}/hideMark/${mark}`, { kind: "hideMark", value: true });
        else edits.delete(`${id}/mark/${mark}`);
      }
      for (const value of added) edits.set(`${id}/mark/${crypto.randomUUID()}`, { kind: "mark", value, order: ++order });
    }, studyMarksMeta);
    if (!accepted) {
      retainDraft("pdf-marks.json", JSON.stringify({ documentId: saved.data.id, strokes: added }));
      return null;
    }
    return studyMarksFor(ydoc, id, saved.data.strokes ?? []);
  };

  const saveStudyPreviewLayout = (id: string, layout: StudyPreviewLayout) => {
    if (!studyDocuments.has(id) && !studySheets.has(id)) return;
    const parsed = studyLayout.safeParse(layout);
    if (!parsed.success) return;
    const accepted = saveStudyEdit(ydoc, (replica) => {
      for (const [field, value] of Object.entries(parsed.data)) {
        studyEdits(replica).set(`${id}/layout/${field}`, { kind: "layout", value: { [field]: value } });
      }
    }, studyPreviewLayoutMeta);
    if (!accepted) setStudyMessage("This piece has reached its Study Space sync limit. The preview layout can’t sync.");
  };

  const saveStudySheetScene = (id: string, scene: string, base: string | undefined, draftId: string) => {
    if (!studySheets.has(id) || studyAttachmentDeleted(ydoc, id)) {
      retainDraft("rough-sheet.excalidraw", scene, draftId);
      return undefined;
    }
    const revision = crypto.randomUUID();
    const accepted = saveStudyEdit(ydoc, (replica) => {
      const edits = studyEdits(replica);
      if (base === "legacy") {
        const sheets = replica.getMap(STUDY_SHEETS_FIELD);
        const saved = studySheet.safeParse(sheets.get(id));
        if (saved.success && saved.data.scene !== undefined) {
          const { scene: _scene, ...metadata } = saved.data;
          sheets.set(id, metadata);
        }
      } else if (base) {
        edits.delete(`${id}/scene/${base}`);
      }
      edits.set(`${id}/scene/${revision}`, { kind: "scene", value: scene });
    });
    if (!accepted) {
      retainDraft("rough-sheet.excalidraw", scene, draftId);
      return undefined;
    }
    return revision;
  };

  const detachStudy = (id: string) => {
    if (!studyDocuments.has(id) && !studySheets.has(id)) return;
    ydoc.transact(() => {
      studyDocuments.delete(id);
      studySheets.delete(id);
      for (const { key } of studyEntries(ydoc, id)) studyEdits(ydoc).delete(`${id}/${key}`);
      studyEdits(ydoc).set(`${id}/deleted/attachment`, { kind: "deleted", value: true });
    });
  };

  const attachStudyPdf = (id: string, file: DocumentItem) => {
    const anchors = studyWidgetKey.getState(editor.state) ?? [];
    const widget = anchors.find((anchor) => anchor.id === id);
    if (!widget) return false;
    const { pos } = widget;
    const order = anchors.filter((anchor) => anchor.pos === pos && studyDocuments.has(anchor.id)).length;
    const anchor = encodeStudyPosition(ydoc, editor.state.doc, pos);
    if (!saveStudyEdit(ydoc, (replica) => replica.getMap(STUDY_DOCUMENTS_FIELD).set(id, { ...file, anchor, order }))) {
      setStudyMessage("This piece has reached its Study Space sync limit. The PDF remains in Files.");
      return false;
    }
    return true;
  };

  const studyInsertionPosition = () => {
    const selection = editor.state.selection.$from;
    // Keep the blank command paragraph below the attachment ready for writing.
    if (selection.depth === 1 && selection.parent.isTextblock && selection.parent.content.size === 0) {
      return selection.before(1);
    }
    return selection.depth ? selection.after(1) : selection.pos;
  };
  const insertStudyWidgets = (items: StudyResource[]) => {
    if (items.length === 0) return;
    const pos = studyInsertionPosition();
    const anchors = studyWidgetKey.getState(editor.state) ?? [];
    editor.view.dispatch(editor.state.tr.setMeta(studyWidgetKey, [...anchors, ...items.map(({ id }) => ({ id, pos }))]));
    setStudyResources((current) => [...current, ...items]);
  };
  const addStudySheet = () => {
    const id = crypto.randomUUID();
    const item: StudyResource = { id, kind: "sheet", name: "Rough sheet", strokes: [] };
    const anchors = studyWidgetKey.getState(editor.state) ?? [];
    const pos = studyInsertionPosition();
    const order = anchors.filter((anchor) => anchor.pos === pos && (studyDocuments.has(anchor.id) || studySheets.has(anchor.id))).length;
    const anchor = encodeStudyPosition(ydoc, editor.state.doc, pos);
    if (!saveStudyEdit(ydoc, (replica) => replica.getMap(STUDY_SHEETS_FIELD).set(id, { id, name: item.name, anchor, order }))) {
      setStudyMessage("This piece has reached its Study Space sync limit. The sheet wasn’t added.");
      return;
    }
    insertStudyWidgets([item]);
    openStudy(id);
  };

  const unsyncedStudy = save.state === "refused" ? studyResources.flatMap((resource) => {
    if (resource.kind === "sheet") {
      return (resource.scenes ?? []).map(({ id, scene }, index) => ({
        id, piece: draftPiece, name: `rough-sheet-version-${index + 1}.excalidraw`, contents: scene,
      }));
    }
    return resource.strokes.length ? [{
      id: resource.id, piece: draftPiece, name: "pdf-marks.json",
      contents: JSON.stringify({ documentId: resource.documentId, strokes: resource.strokes }),
    }] : [];
  }) : [];

  const pictures = usePictureAdder(editor);
  useEffect(() => {
    onPictureFiles.current = (files) => void pictures.addFiles(files);
  }, [pictures]);

  useEffect(() => {
    if (!pieceQuery.study) return;
    if (!studyPreview) {
      replaceLocation(
        loc.pathname + withPieceQuery(loc.search, { study: null, page: 1 }),
        clearOverlayState(window.history.state, "study")
      );
      return;
    }
    if (!studyHydrated) return;
    if (!needsStyle && style !== "notes") {
      replaceLocation(
        loc.pathname + withPieceQuery(loc.search, { study: null, page: 1 }),
        clearOverlayState(window.history.state, "study")
      );
      return;
    }
    if (style !== "notes") return;
    const id = pieceQuery.study;
    const match = studyResources.find((resource) => resource.id === id);
    const inDocs = studyDocuments.has(id) && !studyAttachmentDeleted(ydoc, id);
    const inSheets = studySheets.has(id) && !studyAttachmentDeleted(ydoc, id);
    if (!match && !inDocs && !inSheets) {
      replaceLocation(
        loc.pathname + withPieceQuery(loc.search, { study: null, page: 1 }),
        clearOverlayState(window.history.state, "study")
      );
      return;
    }
    if (match?.kind === "pdf" && !match.documentId && !inDocs) {
      replaceLocation(
        loc.pathname + withPieceQuery(loc.search, { study: null, page: 1 }),
        clearOverlayState(window.history.state, "study")
      );
      return;
    }
    if (match?.kind === "sheet" && new URLSearchParams(loc.search).has("page")) {
      replaceUrl(loc.pathname + withPieceQuery(loc.search, { study: id, page: 1 }));
    }
  }, [pieceQuery.study, studyPreview, studyHydrated, needsStyle, style, studyResources, studyDocuments, studySheets, ydoc, loc.pathname, loc.search]);

  const focusOnPick = useRef(false);
  useLayoutEffect(() => {
    setEditorStyle(editor, style);
    if (focusOnPick.current && !needsStyle) {
      focusOnPick.current = false;
      editor.view.focus();
    }
  }, [editor, style, needsStyle]);

  const changeStyle = (next: PieceStyle) => {
    if (previewStyles) return setPreview(next);
    focusOnPick.current = true;
    setStyle(next);
  };

  // Phone keyboard: the app screen shrinks to the part still showing (see WritingScreen), so the
  // writing ends where the keyboard begins; bring the cursor back into view when it opens.
  const keyboard = useVisibleArea(!wide)?.keyboard ?? 0;
  const previousKeyboard = useRef(0);
  useEffect(() => {
    if (keyboard && !previousKeyboard.current && editor.isFocused) editor.commands.scrollIntoView();
    previousKeyboard.current = keyboard;
  }, [editor, keyboard]);

  // The tool bar: under the top bar on phones (clear of the keyboard), floating at the bottom of
  // the paper on desktop.
  const toolbar = !needsStyle && style && (
    <Toolbar
      editor={editor}
      style={style}
      wide={wide}
      keyboardInset={keyboard}
      words={words}
      language={language}
      onLanguage={setLanguage}
      save={save.state}
      pictures={pictures}
      focusMode={inFocus}
    />
  );

  const scroller = useRef<HTMLDivElement>(null);
  const caretAnchorTop = useRef<number | null>(null);
  const prevInFocus = useRef(inFocus);

  const toggleFocus = (next: boolean) => {
    if (editor && scroller.current) {
      try {
        const rect = scroller.current.getBoundingClientRect();
        const coords = editor.view.coordsAtPos(editor.state.selection.from);
        const visible = coords.top >= rect.top && coords.bottom <= rect.bottom;
        caretAnchorTop.current = visible ? coords.top : null;
      } catch {
        caretAnchorTop.current = null;
      }
    }
    onFocusChange?.(next);
  };

  // Keep the active line anchored vertically (only when the caret is on screen) and keep keyboard
  // focus inside the editor without scrolling to an off-screen caret.
  useLayoutEffect(() => {
    if (prevInFocus.current === inFocus) return;
    prevInFocus.current = inFocus;
    const el = scroller.current;
    if (el && editor && caretAnchorTop.current !== null) {
      try {
        const afterTop = editor.view.coordsAtPos(editor.state.selection.from).top;
        el.scrollTop += afterTop - caretAnchorTop.current;
      } catch {
        // Caret position unavailable (e.g. unmounted view).
      }
      caretAnchorTop.current = null;
    }
    if (wide && editor && !touring && !needsStyle) {
      requestAnimationFrame(() => {
        if (!editor.isDestroyed) editor.view.dom.focus({ preventScroll: true });
      });
    }
  }, [inFocus, editor, wide]);

  return (
    <>
      <h1 className="sr-only">{title ?? (firstLine || "Untitled")}</h1>
      <div
        inert={!inFocus}
        aria-hidden={!inFocus}
        className={`absolute top-3 right-[calc(var(--scrollbar-w)+12px)] z-20 flex items-center gap-2 wide:right-[calc(var(--scrollbar-w)+16px)] ${FOCUS_SLIDE} ${
          inFocus ? "pointer-events-auto translate-y-0 opacity-100" : "pointer-events-none -translate-y-2 opacity-0"
        }`}
      >
        {(save.state === "device" || save.state === "refused" || save.state === "unsafe") && (
          <span
            role="status"
            className="flex items-center gap-1.5 rounded-md border border-line bg-surface/95 px-2.5 py-1 font-sans text-[12px] text-ink-muted"
          >
            {save.state !== "device" && <NoteIcon size={14} />}
            {save.state === "unsafe" ? "Not saved" : save.state === "refused" ? "Not synced" : "On this device"}
          </span>
        )}
        {showEchoes && <ConnectionsButton open={panelOpen} onToggle={onPanelToggle} compact />}
        <button
          type="button"
          onClick={() => toggleFocus(false)}
          data-tour="focus"
          aria-label="Exit focus"
          title="Exit focus (Esc)"
          className="touch-44 flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-line bg-surface/95 p-0 text-ink-muted shadow-[var(--shadow-control)] transition-colors duration-150 hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
        >
          <ExitFocusIcon />
        </button>
      </div>
      <div
        inert={inFocus}
        aria-hidden={inFocus}
        className={`mx-auto grid w-full shrink-0 grid-cols-[minmax(0,1fr)] wide:max-w-[var(--paper-width)] ${FOCUS_COLLAPSE} ${
          inFocus ? "pointer-events-none grid-rows-[0fr] -translate-y-2 opacity-0" : "grid-rows-[1fr] translate-y-0 opacity-100"
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <TopBar
            wide={wide}
            season={season}
            dates={dates}
            title={title}
            firstLine={firstLine}
            onRename={setTitle}
            language={language}
            onLanguage={setLanguage}
            style={style}
            previewStyles={previewStyles}
            onStyle={changeStyle}
            save={save.state}
            panelOpen={panelOpen}
            onPanelToggle={showEchoes ? onPanelToggle : undefined}
            historyOpen={historyOpen}
            onHistoryToggle={onHistoryToggle}
            showMenuButton={showMenuButton}
            onMenu={onMenu}
            note={note}
            hasCover={Boolean(cover)}
            onFocus={() => toggleFocus(true)}
          />
        </div>
      </div>
      {needsStyle && !touring && <StyleCards inFocus={inFocus} onPick={changeStyle} />}
      {!wide && toolbar}
      <FadeScroll ref={scroller} scrollbar="visible" onClickCapture={(event) => {
        const target = event.target;
        const view = editor.view;
        if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
        const last = view.dom.lastElementChild;
        if (style === "notes" && last && event.clientY >= last.getBoundingClientRect().bottom &&
            !target.closest("button, a, input, textarea, [data-study-widget], [role=dialog], [role=listbox]")) {
          const { state } = view;
          const end = state.doc.content.size;
          const trailingAttachment = (studyWidgetKey.getState(state) ?? []).some(({ pos }) => pos === end);
          if (trailingAttachment || !state.doc.lastChild?.isTextblock) {
            const tr = state.tr.insert(end, state.schema.nodes.paragraph!.create());
            view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView());
          } else {
            view.dispatch(state.tr.setSelection(Selection.atEnd(state.doc)).scrollIntoView());
          }
          event.preventDefault();
          event.stopPropagation();
          view.focus();
        } else if (target === event.currentTarget || target === event.currentTarget.firstElementChild ||
            target.matches("[data-writing-content], [data-writing-content] > div")) {
          editor.commands.focus("end");
        }
      }} inert={needsStyle} className={`ink-editor style-${style ?? "neutral"} ${needsStyle && !(previewStyles && preview) ? "hidden" : ""} relative z-0 grow overscroll-y-contain ${wide ? "pb-[40vh]" : "pb-[35vh]"}`}>
        {!needsStyle && <Cover cover={cover} onCover={setCover} defaultStyle={defaultCoverStyle} wide={wide} focusMode={inFocus} />}
        <div
          data-writing-content
          lang={language === "en" || language === "hi" ? language : undefined}
          className={`relative px-8 wide:px-[var(--page-gutter)] transition-[padding] duration-[360ms] ease-[cubic-bezier(0.2,0.7,0.2,1)] motion-reduce:transition-none ${inFocus && !cover ? "pt-14" : cover ? "pt-7 wide:pt-8" : "pt-3 wide:pt-4"}`}
        >
          <ResizeModeProvider editor={editor}>
            <div className="relative mx-auto max-w-[640px]">
              <BlockHandle editor={editor} enabled={style === "notes"}><EditorContent editor={editor} /></BlockHandle>
              <LinkCard editor={editor} />
              {studyPreview && <StudyRecovery drafts={drafts} unsynced={unsyncedStudy} message={studyMessage} />}
              {style && <SlashMenu editor={editor} style={style} onPickPicture={pictures.choose} studyPreview={studyPreview ? { onPDF: () => insertStudyWidgets([{ id: crypto.randomUUID(), kind: "pdf", name: "PDF", strokes: [] }]), onSheet: addStudySheet } : undefined} />}
              {studyPreview && style === "notes" && <>
                <StudyPreview editor={editor} userId={userId} pieceId={pieceId} wide={wide} resources={studyResources} setResources={setStudyResources} active={studyActive} activePage={pieceQuery.page} setActive={(id) => (id ? openStudy(id) : closeStudy(studyActive ?? ""))} onOpenActive={openStudy} onCloseActive={closeStudy} onRemoveActive={removeActiveStudy} onPageChange={setStudyPage} onPdfAttach={attachStudyPdf} onPdfDetach={detachStudy} onPdfMarks={saveStudyMarks} onAttachmentLayout={saveStudyPreviewLayout} onSheetScene={saveStudySheetScene} recovery={<StudyRecovery drafts={drafts} unsynced={unsyncedStudy} message={studyMessage} />} />
              </>}
              {!inFocus && <FinishedPrompt spot={finishing.spot} onToggle={finishing.toggle} />}
            </div>
          </ResizeModeProvider>
        </div>
      </FadeScroll>
      {wide && toolbar}
      {pictures.picking && (
        <PicturePicker wide={wide} purpose="notes" onClose={pictures.closePicker} onPick={(id) => pictures.insert(id)} />
      )}
    </>
  );
}

// The first line with words in it, used as the piece's name until the writer gives one.
function openingLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim() && l.trim() !== "* * *") ?? "";
  return line.trim().slice(0, 80);
}
