import { NodeSelection, Selection, type EditorState, type Transaction } from "@tiptap/pm/state";

/** Move the selected top-level Notes block, including its nested content, as one undoable edit. */
export function moveBlock(state: EditorState, direction: -1 | 1): Transaction | null {
  const { doc, selection } = state;
  const index = selection.$from.index(0);
  if (selection.$to.index(0) !== index && !selection.empty && !(selection instanceof NodeSelection)) return null;
  const other = index + direction;
  if (index >= doc.childCount || other < 0 || other >= doc.childCount) return null;
  return moveBlockTo(state, index, direction < 0 ? index - 1 : index + 2);
}

/** Move one top-level block to a boundary between blocks. */
export function moveBlockTo(state: EditorState, index: number, boundary: number): Transaction | null {
  const { doc, selection } = state;
  if (index < 0 || index >= doc.childCount || boundary < 0 || boundary > doc.childCount || boundary === index || boundary === index + 1) return null;
  let from = 0;
  for (let i = 0; i < index; i++) from += doc.child(i).nodeSize;
  const block = doc.child(index);
  let target = 0;
  for (let i = 0; i < boundary; i++) target += doc.child(i).nodeSize;
  if (boundary > index) target -= block.nodeSize;
  const tr = state.tr.delete(from, from + block.nodeSize).insert(target, block);
  const inside = selection.from >= from && selection.to <= from + block.nodeSize;
  if (inside && selection instanceof NodeSelection && NodeSelection.isSelectable(block)) {
    tr.setSelection(NodeSelection.create(tr.doc, target));
  } else if (inside) {
    const relative = Math.max(0, Math.min(selection.from - from, block.nodeSize - 1));
    tr.setSelection(Selection.near(tr.doc.resolve(target + relative), boundary < index ? -1 : 1));
  }
  return tr;
}
