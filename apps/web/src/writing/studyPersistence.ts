import { studyEntries, type StudySheet, type StudyStroke } from "@ink/schemas";
import type * as Y from "yjs";

export type StoredMark = StudyStroke & { markId: string };
export type SceneRevision = { id: string; scene: string };

export function studyLayoutFor<T extends object>(doc: Y.Doc, id: string, attachment: T): T {
  const fields = studyEntries(doc, id).flatMap(({ edit }) => edit?.kind === "layout" ? [edit.value] : []);
  return Object.assign({}, attachment, ...fields);
}

export function studyMarksFor(doc: Y.Doc, id: string, legacy: StudyStroke[]): StoredMark[] {
  const entries = studyEntries(doc, id).sort((a, b) => a.key.localeCompare(b.key));
  const byKey = new Map(entries.map(({ key, edit }) => [key, edit]));
  const marks = legacy.flatMap((stroke, index) => byKey.has(`hideMark/legacy-${index}`)
    ? [] : [{ ...stroke, markId: `legacy-${index}` }]);
  const added = entries.flatMap(({ key, edit }) => edit?.kind === "mark" ? [{ key, edit }] : []);
  added.sort((a, b) => a.edit.order - b.edit.order || a.key.localeCompare(b.key));
  return [...marks, ...added.map(({ key, edit }) => ({ ...edit.value, markId: key.slice("mark/".length) }))];
}

export function studyScenesFor(doc: Y.Doc, id: string, sheet: StudySheet): SceneRevision[] {
  const entries = studyEntries(doc, id).sort((a, b) => a.key.localeCompare(b.key));
  const scenes = entries.flatMap(({ key, edit }) => edit?.kind === "scene"
    ? [{ id: key.slice("scene/".length), scene: edit.value }] : []);
  if (sheet.scene !== undefined) {
    scenes.unshift({ id: "legacy", scene: sheet.scene });
  }
  return scenes;
}


export function roughSheetText(elements: ReadonlyArray<{ type: string; isDeleted?: unknown; text?: unknown; originalText?: unknown }>): string[] {
  return elements.flatMap((element) => {
    if (element.type !== "text" || element.isDeleted) return [];
    const text = typeof element.originalText === "string" ? element.originalText : element.text;
    return typeof text === "string" && text.trim() ? [text] : [];
  });
}
