import * as Y from "yjs";
import { documentItem, STUDY_DOCUMENTS_FIELD } from "./documents.js";
import { studyAttachmentDeleted } from "./studyEdits.js";
import {
  pieceCover,
  pieceLanguage,
  pieceStyle,
  type EditorDoc,
  type EditorMark,
  type EditorNode,
  type PieceLanguage,
  type PieceStyle
} from "./piece.js";

// The name the editor's Yjs binding stores the document under.
export const EDITOR_FIELD = "default";
// A piece's settings live in the same Yjs document, in a map of their own next to the text,
// so they merge across devices and work offline just like the words do.
export const META_FIELD = "meta";
export const TITLE_MAX = 200;

export type PieceMeta = { title: string | null; language: PieceLanguage | null; style: PieceStyle | null };

function textNodes(text: Y.XmlText): EditorNode[] {
  const nodes: EditorNode[] = [];
  for (const run of text.toDelta() as Array<{ insert: unknown; attributes?: Record<string, unknown> }>) {
    if (typeof run.insert !== "string" || run.insert === "") continue;
    const marks: EditorMark[] = Object.entries(run.attributes ?? {}).map(([type, attrs]) => {
      const hasAttrs = attrs && typeof attrs === "object" && Object.keys(attrs).length > 0;
      return hasAttrs ? { type, attrs: attrs as Record<string, unknown> } : { type };
    });
    nodes.push({ type: "text", text: run.insert, ...(marks.length ? { marks } : {}) });
  }
  return nodes;
}

function elementNode(element: Y.XmlElement): EditorNode {
  const attrs = element.getAttributes() as Record<string, unknown>;
  const content = element.toArray().flatMap((child) =>
    child instanceof Y.XmlText ? textNodes(child) : child instanceof Y.XmlElement ? [elementNode(child)] : []
  );
  return {
    type: element.nodeName,
    ...(Object.keys(attrs).length ? { attrs } : {}),
    ...(content.length ? { content } : {})
  };
}

/**
 * The editor document held in a Yjs document, as the same JSON the editor produces.
 * Reads Yjs' own structure, so the server needs no editor code.
 */
export function ydocToEditorDoc(ydoc: Y.Doc): EditorDoc {
  const content = ydoc
    .getXmlFragment(EDITOR_FIELD)
    .toArray()
    .flatMap((child) => (child instanceof Y.XmlElement ? [elementNode(child)] : []));
  return content.length ? { type: "doc", content } : { type: "doc" };
}

/**
 * The piece's settings from its Yjs document. Anything missing or not valid reads as
 * empty, so a bad client cannot put nonsense in the database columns.
 */
export function ydocToMeta(ydoc: Y.Doc): PieceMeta {
  const meta = ydoc.getMap(META_FIELD);
  const title = meta.get("title");
  const language = pieceLanguage.safeParse(meta.get("language"));
  const style = pieceStyle.safeParse(meta.get("style"));
  return {
    title: typeof title === "string" && title.trim() ? title.trim().slice(0, TITLE_MAX) : null,
    language: language.success ? language.data : null,
    style: style.success ? style.data : null
  };
}

// The editor node that holds a picture in the text (Notes); its `id` names the picture.
export const PICTURE_NODE = "picture";

function pictureElements(parent: Y.XmlFragment | Y.XmlElement, found: Array<{ parent: Y.XmlFragment | Y.XmlElement; element: Y.XmlElement }>) {
  for (const child of parent.toArray()) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === PICTURE_NODE) found.push({ parent, element: child });
    else pictureElements(child, found);
  }
  return found;
}

/** Every picture a piece uses: its cover and the pictures in its text, each id once. */
export function ydocPictureIds(ydoc: Y.Doc): string[] {
  const ids = new Set<string>();
  const cover = pieceCover.safeParse(ydoc.getMap(META_FIELD).get("cover"));
  if (cover.success) ids.add(cover.data.id);
  for (const { element } of pictureElements(ydoc.getXmlFragment(EDITOR_FIELD), [])) {
    const id = element.getAttribute("id");
    if (typeof id === "string" && id) ids.add(id);
  }
  return [...ids];
}

/**
 * Takes a picture out of a piece (its cover and every place in the text), as an ordinary Yjs
 * change, so the writer's devices simply merge it. Returns whether anything changed.
 */
export function removePictureFromYdoc(ydoc: Y.Doc, id: string): boolean {
  let changed = false;
  ydoc.transact(() => {
    const meta = ydoc.getMap(META_FIELD);
    const cover = pieceCover.safeParse(meta.get("cover"));
    if (cover.success && cover.data.id === id) {
      meta.delete("cover");
      changed = true;
    }
    // From the end, so earlier positions stay valid.
    for (const { parent, element } of pictureElements(ydoc.getXmlFragment(EDITOR_FIELD), []).reverse()) {
      if (element.getAttribute("id") !== id) continue;
      parent.delete(parent.toArray().indexOf(element), 1);
      changed = true;
    }
  });
  return changed;
}

export function ydocDocumentIds(ydoc: Y.Doc): string[] {
  const ids = new Set<string>();
  for (const [id, value] of ydoc.getMap(STUDY_DOCUMENTS_FIELD)) {
    if (studyAttachmentDeleted(ydoc, id)) continue;
    const result = documentItem.safeParse(value);
    if (result.success) ids.add(result.data.id.toLowerCase());
  }
  return [...ids];
}

function filterNodePictures(node: EditorNode, allowed: ReadonlySet<string>): EditorNode | null {
  if (node.type === PICTURE_NODE) {
    const id = node.attrs?.id;
    return typeof id === "string" && allowed.has(id) ? node : null;
  }
  if (!node.content) return node;
  const content = node.content
    .map((child) => filterNodePictures(child, allowed))
    .filter((child): child is EditorNode => child !== null);
  return { ...node, ...(content.length ? { content } : { content: undefined }) };
}

/** Keeps only inline picture nodes whose IDs are in `allowed`. */
export function filterEditorDocPictures(doc: EditorDoc, allowed: ReadonlySet<string>): EditorDoc {
  if (!doc.content?.length) return { type: "doc" };
  const content = doc.content
    .map((child) => filterNodePictures(child, allowed))
    .filter((child): child is EditorNode => child !== null);
  return content.length ? { type: "doc", content } : { type: "doc" };
}

function marksToYAttributes(marks: EditorMark[] | undefined): Record<string, Record<string, unknown>> | undefined {
  if (!marks?.length) return undefined;
  const attrs: Record<string, Record<string, unknown>> = {};
  for (const mark of marks) {
    attrs[mark.type] = mark.attrs ? { ...mark.attrs } : {};
  }
  return attrs;
}

function buildXmlElement(node: EditorNode): Y.XmlElement {
  const element = new Y.XmlElement(node.type);
  return element;
}

function populateXmlElement(element: Y.XmlElement, node: EditorNode): void {
  if (node.attrs) {
    for (const [key, value] of Object.entries(node.attrs)) {
      if (value !== undefined) element.setAttribute(key, value as never);
    }
  }
  if (!node.content?.length) return;
  let currentText: Y.XmlText | null = null;
  for (const child of node.content) {
    if (child.type === "text") {
      if (!child.text) continue;
      if (!currentText) {
        currentText = new Y.XmlText();
        element.push([currentText]);
      }
      currentText.insert(currentText.length, child.text, marksToYAttributes(child.marks));
    } else {
      currentText = null;
      const childElement = buildXmlElement(child);
      element.push([childElement]);
      populateXmlElement(childElement, child);
    }
  }
}

/**
 * Replaces a Yjs document's editor body (and optionally its title) in one forward transaction,
 * leaving writing style, language, cover and Study attachments untouched so synced devices converge.
 */
export function applyEditorDocToYdoc(ydoc: Y.Doc, doc: EditorDoc, title?: string | null): void {
  ydoc.transact(() => {
    const fragment = ydoc.getXmlFragment(EDITOR_FIELD);
    if (fragment.length > 0) fragment.delete(0, fragment.length);
    for (const node of doc.content ?? []) {
      if (node.type === "text") continue;
      const element = buildXmlElement(node);
      fragment.push([element]);
      populateXmlElement(element, node);
    }
    if (title !== undefined) {
      const meta = ydoc.getMap(META_FIELD);
      const cleaned = typeof title === "string" ? title.trim().slice(0, TITLE_MAX) : "";
      if (cleaned) meta.set("title", cleaned);
      else meta.delete("title");
    }
  });
}

/**
 * Replaces or inserts one top-level editor block in a single forward Yjs transaction,
 * leaving all other blocks and piece settings untouched.
 */
export function applyBlockToYdoc(
  ydoc: Y.Doc,
  node: EditorNode,
  targetIndex: number,
  mode: "replace" | "insert"
): boolean {
  if (node.type === "text") return false;
  let changed = false;
  ydoc.transact(() => {
    const fragment = ydoc.getXmlFragment(EDITOR_FIELD);
    const element = buildXmlElement(node);
    if (mode === "replace" && targetIndex >= 0 && targetIndex < fragment.length) {
      fragment.delete(targetIndex, 1);
      fragment.insert(targetIndex, [element]);
      populateXmlElement(element, node);
      changed = true;
    } else {
      const index = Math.min(Math.max(0, targetIndex), fragment.length);
      fragment.insert(index, [element]);
      populateXmlElement(element, node);
      changed = true;
    }
  });
  return changed;
}
