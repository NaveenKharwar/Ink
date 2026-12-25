import { randomUUID } from "node:crypto";
import {
  EDITOR_FIELD,
  STUDY_DOCUMENTS_FIELD,
  STUDY_EDITS_FIELD,
  STUDY_SHEETS_FIELD,
  SYNC_BINARY_LIMIT,
  applyEditorDocToYdoc,
  filterEditorDocPictures,
  parseStudyScene,
  studyDocument,
  studySheet,
  studySnapshot,
  validStudyChange,
  docToPlainText,
  removePictureFromYdoc,
  ydocDocumentIds,
  ydocPictureIds,
  ydocToEditorDoc,
  ydocToMeta,
  type DocumentItem,
  type EditorDoc,
  type PieceMeta,
  type VersionStudyBlock
} from "@ink/schemas";
import * as Y from "yjs";

/** The bytes the client sent are not valid Yjs data. */
export class InvalidUpdateError extends Error {}
export class InvalidStoredDocumentError extends Error {}
export class StudyLimitError extends Error {}

export type Merged = {
  /** The whole document, to store. */
  state: Uint8Array;
  /** What the client is missing, to send back. */
  diff: Uint8Array;
  /** What the server has now. */
  stateVector: Uint8Array;
  /** Derived copies (words, title, language), kept next to the document for reading and search. */
  content: EditorDoc;
  text: string;
  meta: PieceMeta;
  /** The pictures the piece uses (cover and text). */
  pictureIds: string[];
  documentIds: string[];
};

/**
 * Yjs merges are order-independent and safe to repeat, so a retried or duplicated
 * sync never changes the result. Throws if the bytes are not valid Yjs data.
 */
export function mergeYdoc(stored: Uint8Array | null, incoming: Uint8Array | null, clientVector: Uint8Array): Merged {
  const doc = new Y.Doc();
  try {
    try {
      if (stored?.length) Y.applyUpdate(doc, stored);
      if (doc.store.pendingStructs || doc.store.pendingDs) throw new Error("Incomplete stored document");
    } catch (cause) {
      throw new InvalidStoredDocumentError("Stored document could not be read", { cause });
    }
    const before = incoming ? studySnapshot(doc) : undefined;
    let diff: Uint8Array;
    try {
      if (incoming?.length) Y.applyUpdate(doc, incoming);
      if (doc.store.pendingStructs || doc.store.pendingDs) throw new Error("Incomplete update");
      diff = Y.encodeStateAsUpdate(doc, clientVector);
    } catch (cause) {
      throw new InvalidUpdateError("Update could not be read", { cause });
    }
    const state = Y.encodeStateAsUpdate(doc);
    if (before && (!validStudyChange(doc, before, state.length) ||
        ((doc.getMap(STUDY_DOCUMENTS_FIELD).size || doc.getMap(STUDY_SHEETS_FIELD).size) &&
        (stored?.length ?? 0) <= SYNC_BINARY_LIMIT && state.length > SYNC_BINARY_LIMIT))) {
      throw new StudyLimitError();
    }
    const content = ydocToEditorDoc(doc);
    return {
      state,
      diff,
      stateVector: Y.encodeStateVector(doc),
      content,
      text: docToPlainText(content),
      meta: ydocToMeta(doc),
      pictureIds: ydocPictureIds(doc),
      documentIds: ydocDocumentIds(doc)
    };
  } finally {
    doc.destroy();
  }
}

/**
 * The piece with a picture taken out (cover and text), made as an ordinary Yjs change so the
 * writer's devices merge it on their next sync. Null when the piece didn't use it.
 */
export function withoutPicture(stored: Uint8Array, pictureId: string): Merged | null {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, stored);
    const changed = removePictureFromYdoc(doc, pictureId);
    return changed ? mergeYdoc(Y.encodeStateAsUpdate(doc), null, new Uint8Array([0])) : null;
  } finally {
    doc.destroy();
  }
}

/**
 * Applies a saved version's words, title, and lightweight Study block refs (presence + position)
 * onto the stored Yjs document as a single forward transaction, stripping deleted inline pictures
 * and unowned documents while preserving style, language, cover, and existing strokes/scenes.
 */
export function applyRestoredVersion(
  stored: Uint8Array,
  content: EditorDoc,
  title: string | null,
  allowedPictureIds: ReadonlySet<string>,
  clientVector: Uint8Array,
  studyBlocks?: VersionStudyBlock[],
  allowedDocumentIds?: ReadonlySet<string>,
  documentMeta?: ReadonlyMap<string, DocumentItem>
): Merged {
  const doc = new Y.Doc();
  try {
    try {
      if (stored.length) Y.applyUpdate(doc, stored);
      if (doc.store.pendingStructs || doc.store.pendingDs) throw new Error("Incomplete stored document");
    } catch (cause) {
      throw new InvalidStoredDocumentError("Stored document could not be read", { cause });
    }
    const filtered = filterEditorDocPictures(content, allowedPictureIds);
    const before = studySnapshot(doc);
    doc.transact(() => {
      applyEditorDocToYdoc(doc, filtered, title);
      if (studyBlocks) {
        const docsMap = doc.getMap(STUDY_DOCUMENTS_FIELD);
        const sheetsMap = doc.getMap(STUDY_SHEETS_FIELD);
        const editsMap = doc.getMap(STUDY_EDITS_FIELD);
        const fragment = doc.getXmlFragment(EDITOR_FIELD);
        const freshAnchor = (block: VersionStudyBlock): number[] | undefined => {
          if (block.blockIndex !== undefined) {
            const clamped = Math.min(Math.max(0, block.blockIndex), fragment.length);
            return Array.from(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(fragment, clamped, -1)));
          }
          return block.anchor;
        };
        const orderedStudyBlocks = [...studyBlocks].sort((a, b) => {
          const ai = a.blockIndex ?? Number.MAX_SAFE_INTEGER;
          const bi = b.blockIndex ?? Number.MAX_SAFE_INTEGER;
          if (ai !== bi) return ai - bi;
          const ao = a.order ?? Number.MAX_SAFE_INTEGER;
          const bo = b.order ?? Number.MAX_SAFE_INTEGER;
          if (ao !== bo) return ao - bo;
          return a.id.localeCompare(b.id);
        });
        for (const block of orderedStudyBlocks) {
          const anchor = freshAnchor(block);
          if (block.kind === "pdf") {
            if (!block.documentId || (allowedDocumentIds && !allowedDocumentIds.has(block.documentId))) continue;
            // Remove any duplicate attachment referencing the same PDF under a different attachment ID.
            for (const [otherId, otherRaw] of [...docsMap.entries()]) {
              if (otherId === block.id || !otherRaw || typeof otherRaw !== "object") continue;
              if ((otherRaw as Record<string, unknown>).id === block.documentId) {
                docsMap.delete(otherId);
                editsMap.set(`${otherId}/deleted/attachment`, { kind: "deleted", value: true });
              }
            }
            const existing = docsMap.get(block.id);
            const fallback = documentMeta?.get(block.documentId);
            const base =
              existing && typeof existing === "object"
                ? (existing as Record<string, unknown>)
                : fallback
                  ? { id: fallback.id, name: fallback.name, bytes: fallback.bytes }
                  : block.bytes
                    ? { id: block.documentId, name: block.name, bytes: block.bytes }
                    : null;
            if (!base) continue;
            const candidate = {
              ...base,
              id: block.documentId,
              name: block.name,
              ...(anchor ? { anchor } : {}),
              ...(block.order !== undefined ? { order: block.order } : {})
            };
            if (!studyDocument.safeParse(candidate).success) continue;
            editsMap.delete(`${block.id}/deleted/attachment`);
            editsMap.delete(`${block.id}/layout/anchor`);
            editsMap.delete(`${block.id}/layout/order`);
            docsMap.set(block.id, candidate);
          } else {
            const existing = sheetsMap.get(block.id);
            const base = existing && typeof existing === "object" ? (existing as Record<string, unknown>) : {};
            const candidate = {
              ...base,
              id: block.id,
              name: block.name,
              ...(anchor ? { anchor } : {}),
              ...(block.order !== undefined ? { order: block.order } : {})
            };
            if (!studySheet.safeParse(candidate).success) continue;
            editsMap.delete(`${block.id}/deleted/attachment`);
            editsMap.delete(`${block.id}/layout/anchor`);
            editsMap.delete(`${block.id}/layout/order`);
            sheetsMap.set(block.id, candidate);
            if (block.scene && parseStudyScene(block.scene)) {
              const hasScene = [...editsMap.keys()].some((k) => k.startsWith(`${block.id}/scene/`));
              if (!hasScene) {
                editsMap.set(`${block.id}/scene/${randomUUID()}`, { kind: "scene", value: block.scene });
              }
            }
          }
        }
      }
    });
    const state = Y.encodeStateAsUpdate(doc);
    if (studyBlocks && studyBlocks.length > 0 && !validStudyChange(doc, before, state.length)) {
      throw new StudyLimitError();
    }
    let diff: Uint8Array;
    try {
      diff = Y.encodeStateAsUpdate(doc, clientVector);
    } catch (cause) {
      throw new InvalidUpdateError("State vector could not be read", { cause });
    }
    const nextContent = ydocToEditorDoc(doc);
    return {
      state,
      diff,
      stateVector: Y.encodeStateVector(doc),
      content: nextContent,
      text: docToPlainText(nextContent),
      meta: ydocToMeta(doc),
      pictureIds: ydocPictureIds(doc),
      documentIds: ydocDocumentIds(doc)
    };
  } finally {
    doc.destroy();
  }
}
