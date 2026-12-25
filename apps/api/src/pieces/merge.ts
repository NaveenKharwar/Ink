import { STUDY_DOCUMENTS_FIELD, STUDY_SHEETS_FIELD, SYNC_BINARY_LIMIT, applyEditorDocToYdoc, filterEditorDocPictures, studySnapshot, validStudyChange, docToPlainText, removePictureFromYdoc, ydocDocumentIds, ydocPictureIds, ydocToEditorDoc, ydocToMeta, type EditorDoc, type PieceMeta } from "@ink/schemas";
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
 * Applies a saved version's words and title onto the stored Yjs document as a single forward
 * transaction, stripping deleted inline pictures while preserving style, language, cover and Study state.
 */
export function applyRestoredVersion(
  stored: Uint8Array,
  content: EditorDoc,
  title: string | null,
  allowedPictureIds: ReadonlySet<string>,
  clientVector: Uint8Array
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
    applyEditorDocToYdoc(doc, filtered, title);
    const state = Y.encodeStateAsUpdate(doc);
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
