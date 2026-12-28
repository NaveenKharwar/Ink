import * as Y from "yjs";
import {
  inspectStudyScene, parseStudyScene, studyDocument, studyEdit, studySheet, STUDY_ATTACHMENT_LIMIT,
  STUDY_DOCUMENTS_FIELD, STUDY_EDITS_FIELD, STUDY_FILE_LIMIT, STUDY_POINT_LIMIT,
  STUDY_SHEETS_FIELD, type StudyEdit,
} from "./documents.js";
import { SYNC_BINARY_LIMIT } from "./sync.js";

const editKey = /^[0-9a-f-]{36}\/(?:layout\/(?:alignment|anchor|order|previewHeight|previewWidth)|(?:scene|mark)\/[0-9a-f-]{36}|hideMark\/legacy-\d{1,4}|deleted\/attachment)$/i;

export function studyEdits(doc: Y.Doc) {
  return doc.getMap<StudyEdit>(STUDY_EDITS_FIELD);
}

export function studyAttachmentDeleted(doc: Y.Doc, id: string) {
  return studyEdits(doc).has(`${id}/deleted/attachment`);
}

export function studyEntries(doc: Y.Doc, id: string) {
  return [...studyEdits(doc)].filter(([key]) => key.startsWith(`${id}/`))
    .map(([key, edit]) => ({ key: key.slice(id.length + 1), edit }));
}

export function studyMaps(doc: Y.Doc) {
  return [doc.getMap(STUDY_DOCUMENTS_FIELD), doc.getMap(STUDY_SHEETS_FIELD), studyEdits(doc)] as const;
}

export function validStudyEditKey(key: string, value: StudyEdit) {
  const [, kind, field] = key.split("/");
  return editKey.test(key) && kind === value.kind &&
    (value.kind !== "layout" || (Object.keys(value.value).length === 1 && Object.hasOwn(value.value, field!)));
}

// Validate all new values. Existing unreadable entries remain exportable and can be deleted.
export function validStudyChange(doc: Y.Doc, before: ReadonlyArray<ReadonlyMap<string, unknown>>, bytes: number): boolean {
  const [pdfs, sheets, edits] = studyMaps(doc);
  let changed = false;
  for (const [index, map] of studyMaps(doc).entries()) {
    const previous = before[index]!;
    if (map.size !== previous.size) changed = true;
    for (const [key, value] of map) {
      if (previous.has(key) && previous.get(key) === value) continue;
      changed = true;
      if (index === 0 && !studyDocument.safeParse(value).success) return false;
      if (index === 1) {
        const result = studySheet.safeParse(value);
        if (!result.success || (result.data.scene !== undefined && !parseStudyScene(result.data.scene))) return false;
      }
      if (index === 2) {
        const result = studyEdit.safeParse(value);
        if (!result.success || !validStudyEditKey(key, result.data)) return false;
      }
    }
  }
  if (!changed) return true;
  const onlyRemoving = studyMaps(doc).every((map, index) =>
    [...map].every(([key, value]) => (index === 2 && key.endsWith("/deleted/attachment")) ||
      (before[index]!.has(key) && before[index]!.get(key) === value)));
  if (edits.size > 8192 && edits.size > before[2]!.size) return false;
  if (onlyRemoving) return true;
  if (bytes > SYNC_BINARY_LIMIT || pdfs.size + sheets.size > STUDY_ATTACHMENT_LIMIT || edits.size > 8192) return false;
  let points = 0;
  let files = 0;
  let pixels = 0;
  const countScene = (value: string) => {
    const scene = inspectStudyScene(value);
    if (!scene) return;
    files += Object.keys(scene.data.files ?? {}).length;
    pixels += scene.pixels;
    for (const element of scene.data.elements) points += element.points?.length ?? 0;
  };
  const markCounts = new Map<string, number>();
  for (const [key, edit] of edits) {
    if (edit?.kind === "scene" && typeof edit.value === "string") countScene(edit.value);
    if (edit?.kind === "mark" && Array.isArray(edit.value?.points)) {
      const id = key.split("/")[0]!;
      points += edit.value.points.length;
      markCounts.set(id, (markCounts.get(id) ?? 0) + 1);
    }
  }
  for (const [id, value] of pdfs) {
    const parsed = studyDocument.safeParse(value);
    if (!parsed.success || studyAttachmentDeleted(doc, id)) continue;
    let marks = markCounts.get(id) ?? 0;
    for (const [index, stroke] of (parsed.data.strokes ?? []).entries()) {
      if (edits.has(`${id}/hideMark/legacy-${index}`)) continue;
      points += stroke.points.length;
      marks++;
    }
    if (marks > 2000) return false;
  }
  for (const [id, value] of sheets) {
    if (studyAttachmentDeleted(doc, id)) continue;
    const parsed = studySheet.safeParse(value);
    if (parsed.success && parsed.data.scene !== undefined) countScene(parsed.data.scene);
  }
  return points <= STUDY_POINT_LIMIT && files <= STUDY_FILE_LIMIT && pixels <= 32_000_000;
}

export function studySnapshot(doc: Y.Doc) {
  return studyMaps(doc).map((map) => new Map<string, unknown>(map));
}
