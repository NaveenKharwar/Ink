import { EDITOR_FIELD } from "@ink/schemas";
import * as Y from "yjs";
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { moveBlockTo } from "./moveBlock";

export type StudyAnchor = { id: string; pos: number };
export const studyMoveMeta = "studyWidgetMove";
export const studyWidgetKey = new PluginKey<StudyAnchor[]>("studyPreviewWidgets");

export type StudyEntry = { kind: "block"; pos: number; size: number } | { kind: "resource"; id: string; pos: number };
export function studyEntries(editor: Editor): StudyEntry[] {
  const anchors = studyWidgetKey.getState(editor.state) ?? [];
  const entries: StudyEntry[] = [];
  let pos = 0;
  editor.state.doc.forEach((node) => {
    anchors.filter((anchor) => anchor.pos === pos).forEach((anchor) => entries.push({ kind: "resource", ...anchor }));
    entries.push({ kind: "block", pos, size: node.nodeSize });
    pos += node.nodeSize;
  });
  anchors.filter((anchor) => anchor.pos === pos).forEach((anchor) => entries.push({ kind: "resource", ...anchor }));
  return entries;
}

export function moveStudyEntry(editor: Editor, id: string, boundary: number) {
  const anchors = reorderedStudyAnchors(studyEntries(editor), id, boundary);
  if (anchors) editor.view.dispatch(editor.state.tr.setMeta(studyWidgetKey, anchors).setMeta(studyMoveMeta, true));
}

/** Move a text block or temporary study item across the combined visible sequence. */
export function moveVisibleEntry(editor: Editor, index: number, boundary: number): boolean {
  const original = studyEntries(editor);
  if (index < 0 || index >= original.length || boundary < 0 || boundary > original.length || boundary === index || boundary === index + 1) return false;
  const entries = [...original];
  const [item] = entries.splice(index, 1);
  if (!item) return false;
  const destination = boundary > index ? boundary - 1 : boundary;
  entries.splice(destination, 0, item);
  let tr = editor.state.tr;
  if (item.kind === "block") {
    const sourceBlock = original.slice(0, index).filter((entry) => entry.kind === "block").length;
    const targetBlock = original.slice(0, boundary).filter((entry) => entry.kind === "block").length;
    tr = moveBlockTo(editor.state, sourceBlock, targetBlock) ?? tr;
  }
  let pos = 0;
  const anchors: StudyAnchor[] = [];
  entries.forEach((entry) => { if (entry.kind === "block") pos += entry.size; else anchors.push({ id: entry.id, pos }); });
  tr.setMeta(studyWidgetKey, anchors).setMeta(studyMoveMeta, true);
  editor.view.dispatch(tr);
  return true;
}

export function reorderedStudyAnchors(source: StudyEntry[], id: string, boundary: number): StudyAnchor[] | null {
  const entries = [...source];
  const index = entries.findIndex((entry) => entry.kind === "resource" && entry.id === id);
  if (index < 0 || boundary < 0 || boundary > entries.length || boundary === index || boundary === index + 1) return null;
  const [item] = entries.splice(index, 1);
  if (!item) return null;
  entries.splice(boundary > index ? boundary - 1 : boundary, 0, item);
  let pos = 0;
  const anchors: StudyAnchor[] = [];
  entries.forEach((entry) => { if (entry.kind === "block") pos += entry.size; else anchors.push({ id: entry.id, pos }); });
  return anchors;
}

/** A widget boundary is always between top-level document blocks. */
export function blockBoundaries(doc: import("@tiptap/pm/model").Node): number[] {
  const result = [0]; let pos = 0;
  doc.forEach((node) => { pos += node.nodeSize; result.push(pos); });
  return result;
}

export function encodeStudyPosition(ydoc: Y.Doc, doc: Parameters<typeof blockBoundaries>[0], pos: number): number[] {
  const fragment = ydoc.getXmlFragment(EDITOR_FIELD);
  const index = blockBoundaries(doc).indexOf(pos);
  return Array.from(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(fragment, Math.min(index < 0 ? fragment.length : index, fragment.length), -1)));
}

export function resolveStudyPosition(ydoc: Y.Doc, doc: Parameters<typeof blockBoundaries>[0], anchor: number[] | undefined): number | undefined {
  if (!anchor) return undefined;
  try {
    const position = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(Uint8Array.from(anchor)), ydoc);
    if (position?.type === ydoc.getXmlFragment(EDITOR_FIELD)) return blockBoundaries(doc)[position.index];
  } catch {
    // A damaged anchor falls back to the end of the Note.
  }
  return undefined;
}

export const StudyWidgets = Extension.create({
  name: "studyPreviewWidgets",
  addProseMirrorPlugins() {
    const hosts = new Map<string, HTMLElement>();
    return [new Plugin<StudyAnchor[]>({
      key: studyWidgetKey,
      state: {
        init: () => [],
        apply: (tr, previous) => {
          const changed = tr.getMeta(studyWidgetKey) as StudyAnchor[] | undefined;
          if (changed) {
            const ids = new Set(changed.map((anchor) => anchor.id));
            for (const id of hosts.keys()) if (!ids.has(id)) hosts.delete(id);
            return changed;
          }
          if (!tr.docChanged) return previous;
          const boundaries = blockBoundaries(tr.doc);
          return previous.map((anchor) => {
            const mapped = tr.mapping.map(anchor.pos, -1);
            const pos = boundaries.reduce((best, candidate) => Math.abs(candidate - mapped) < Math.abs(best - mapped) ? candidate : best, boundaries[0]!);
            return { ...anchor, pos };
          });
        }
      },
      props: {
        decorations(state) {
          const anchors = studyWidgetKey.getState(state) ?? [];
          return DecorationSet.create(state.doc, anchors.map((anchor, index) => Decoration.widget(anchor.pos, () => {
            const existing = hosts.get(anchor.id);
            if (existing) return existing;
            const host = document.createElement("div");
            host.dataset.studyWidget = anchor.id;
            host.dataset.blockMoveSurface = "";
            host.contentEditable = "false";
            hosts.set(anchor.id, host);
            return host;
          }, { key: anchor.id, side: index + 1, stopEvent: () => true, ignoreSelection: true })));
        }
      }
    })];
  }
});
