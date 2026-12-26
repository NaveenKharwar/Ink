/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { Editor, getSchema } from "@tiptap/core";
import { EditorState, NodeSelection, Plugin, type Transaction } from "@tiptap/pm/state";
import { docToPlainText } from "@ink/schemas";
import { countCharacters, countWords } from "./counts.ts";
import { enter, setEditorStyle, styleOf, writingExtensions } from "./extensions.ts";

test("the editor starts without a style and a choice never rewrites the document", () => {
  const editor = new Editor({ extensions: writingExtensions, content: { type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "- unchanged" }, { type: "hardBreak" }, { type: "text", text: "  text" }] }
  ] } });
  const before = editor.getJSON();
  assert.equal(styleOf(editor), null);
  assert.equal(enter(editor), false);
  for (const style of ["notes", "poem", "story", null] as const) {
    setEditorStyle(editor, style);
    assert.equal(styleOf(editor), style);
    assert.deepEqual(editor.getJSON(), before);
  }
  editor.destroy();
});

test("Notes exits an empty list item after a second Enter", () => {
  const editor = new Editor({ extensions: writingExtensions, content: { type: "doc", content: [
    { type: "bulletList", content: [
      { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "One" }] }] },
      { type: "listItem", content: [{ type: "paragraph" }] }
    ] }
  ] } });
  setEditorStyle(editor, "notes");
  editor.commands.setTextSelection(editor.state.doc.content.size - 2);
  assert.equal(enter(editor), true);
  assert.deepEqual(editor.getJSON().content?.map((node) => node.type), ["bulletList", "paragraph"]);
  editor.destroy();
});

test("Notes links a URL when Enter ends its paragraph", () => {
  const editor = new Editor({ extensions: writingExtensions, content: { type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "https://example.com" }] }
  ] } });
  setEditorStyle(editor, "notes");
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  assert.equal(enter(editor), false);
  assert.equal(editor.getJSON().content?.[0]?.content?.[0]?.marks?.[0]?.attrs?.href, "https://example.com");
  editor.destroy();
});
import { plainTextToDoc } from "./paste.ts";
import { moveBlock, moveBlockTo } from "./moveBlock.ts";
import { moveVisibleEntry, reorderedStudyAnchors, studyEntries, studyWidgetKey, type StudyAnchor, type StudyEntry } from "./studyWidgets.ts";
import { PalmRejection, type ContactSample } from "../writing/palmRejection.ts";

const drawingContact = (id: number, x: number, width = 1, type = "touch", time = 100): ContactSample => ({ id, type, width, height: width, clientX: x, clientY: 0, point: { x, y: 0 }, time });

test("a small moving contact remains available when a larger palm arrived first", () => {
  const filter = new PalmRejection<string>();
  filter.down(drawingContact(1, 0, 4), "palm");
  filter.move(drawingContact(1, 15, 17));
  filter.down(drawingContact(2, 30, 1.67), "stylus");
  filter.move(drawingContact(2, 38, 1.67));
  assert.equal(filter.up(1), null);
  assert.deepEqual(filter.up(2)?.points, [{ x: 30, y: 0 }, { x: 38, y: 0 }]);
});

test("ambiguous contacts remain independent and finger taps are preserved", () => {
  const filter = new PalmRejection<string>();
  filter.down(drawingContact(1, 0), "first");
  filter.down(drawingContact(2, 20), "second");
  filter.move(drawingContact(2, 30, 1, "touch", 150));
  assert.equal(filter.previews().length, 2);
  assert.equal(filter.up(2)?.value, "second");
  assert.equal(filter.up(1)?.value, "first");
});

test("a pen takes priority, cancellations disappear, and one large sample does not erase a stroke", () => {
  const filter = new PalmRejection<string>();
  filter.down(drawingContact(1, 0, 50), "palm");
  filter.down(drawingContact(2, 10, 1, "pen"), "pen");
  assert.equal(filter.up(1), null);
  assert.equal(filter.up(2, false, 110)?.value, "pen");
  filter.reset();
  filter.down(drawingContact(3, 0), "cancelled");
  assert.equal(filter.up(3, true), null);
  filter.down(drawingContact(4, 0, 2), "finger");
  filter.move(drawingContact(4, 10, 50));
  filter.move(drawingContact(4, 20, 2));
  assert.equal(filter.up(4)?.value, "finger");
  assert.deepEqual(filter.previews(), []);
});

test("touch previews wait briefly, pen cooldown expires, and 1×1 contacts remain usable", () => {
  const filter = new PalmRejection<string>();
  filter.down(drawingContact(1, 0, 1, "touch", 0), "finger");
  assert.deepEqual(filter.previews(), []);
  filter.move(drawingContact(1, 5, 1, "touch", 45));
  assert.equal(filter.previews()[0]?.value, "finger");
  assert.equal(filter.up(1, false, 50)?.value, "finger");
  filter.down(drawingContact(2, 0, 1, "pen", 60), "pen");
  filter.up(2, false, 80);
  filter.down(drawingContact(3, 0, 1, "touch", 100), "palm");
  assert.equal(filter.up(3, false, 120), null);
  filter.down(drawingContact(4, 0, 1, "touch", 500), "finger");
  assert.equal(filter.up(4, false, 510)?.value, "finger");
});

test("contact area is evaluated without dropping a tap after a broad touch", () => {
  const filter = new PalmRejection<string>();
  const wide = { ...drawingContact(1, 0, 1, "touch", 0), width: 100, height: 30 };
  filter.down(wide, "broad");
  assert.equal(filter.up(1, false, 10), null);
  filter.down(drawingContact(2, 10, 1, "touch", 15), "brief nearby contact");
  assert.equal(filter.up(2, false, 25)?.value, "brief nearby contact");
  filter.down(drawingContact(3, 10, 1, "touch", 200), "intentional tap");
  assert.equal(filter.up(3, false, 215)?.value, "intentional tap");
});

test("an ambiguous stationary cluster does not block a moving contact", () => {
  const filter = new PalmRejection<string>();
  filter.down(drawingContact(1, 0, 1, "touch", 0), "palm one");
  filter.down(drawingContact(2, 10, 1, "touch", 1), "palm two");
  filter.down(drawingContact(3, 40, 1, "touch", 2), "writing");
  filter.move(drawingContact(1, 0, 1, "touch", 100));
  filter.move(drawingContact(2, 10, 1, "touch", 101));
  filter.move(drawingContact(3, 60, 1, "touch", 140));
  assert.equal(filter.up(1, false, 150), null);
  assert.equal(filter.up(2, false, 151), null);
  assert.equal(filter.up(3, false, 152)?.value, "writing");
});

test("a touch that rapidly grows is discarded without applying the rule to unknown geometry", () => {
  const filter = new PalmRejection<string>();
  filter.down(drawingContact(1, 0, 1.67, "touch", 0), "growing palm");
  filter.move(drawingContact(1, 4, 9, "touch", 180));
  filter.move(drawingContact(1, 8, 10, "touch", 200));
  assert.equal(filter.up(1, false, 220), null);
  filter.down(drawingContact(2, 0, 1, "touch", 300), "unknown geometry");
  filter.move(drawingContact(2, 4, 9, "touch", 320));
  filter.move(drawingContact(2, 8, 10, "touch", 340));
  assert.equal(filter.up(2, false, 360)?.value, "unknown geometry");
});

test("finger mode accepts a broad moving contact while stylus mode rejects it", () => {
  const finger = new PalmRejection<string>({ fingerMode: true });
  const stylus = new PalmRejection<string>();
  for (const filter of [finger, stylus]) {
    filter.down(drawingContact(1, 0, 50, "touch", 0), "mark");
    filter.move(drawingContact(1, 20, 65, "touch", 60));
  }
  assert.equal(finger.up(1, false, 90)?.value, "mark");
  assert.equal(stylus.up(1, false, 90), null);
});

test("words are counted in English, Hindi and Hinglish", () => {
  assert.equal(countWords("The kettle clicks off"), 4);
  assert.equal(countWords("पिता के हाथों में लोहे की गंध थी,"), 8);
  assert.equal(countWords("Yaar, aaj phir chai thandi ho gayi."), 7);
  assert.equal(countWords(""), 0);
});

test("a Devanagari conjunct counts as one visible character", () => {
  assert.equal(countCharacters("क्ष"), 1);
  assert.equal(countCharacters("हाथों"), 2);
  assert.equal(countCharacters("a b"), 2);
});

test("moving a Notes block keeps nested content and selection, and respects document edges", () => {
  const editor = new Editor({ extensions: writingExtensions, content: { type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "First" }] },
    { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "Second" }] }] },
    { type: "paragraph", content: [{ type: "text", text: "Third" }] }
  ] } });
  let state = editor.state;
  assert.equal(moveBlock(state, -1), null);
  state = state.apply(moveBlock(state, 1)!);
  assert.deepEqual(state.doc.content.content.map((node) => node.type.name), ["blockquote", "paragraph", "paragraph"]);
  assert.equal(state.doc.child(0).textContent, "Second");
  assert.equal(state.selection.$from.parent.textContent, "First");
  state = state.apply(moveBlock(state, 1)!);
  assert.equal(moveBlock(state, 1), null);
  assert.deepEqual(state.doc.content.content.map((node) => node.textContent), ["Second", "Third", "First"]);
  editor.destroy();
});

test("dragging a block to an arbitrary boundary preserves its content", () => {
  const editor = new Editor({ extensions: writingExtensions, content: { type: "doc", content: [
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Heading" }] },
    { type: "paragraph", content: [{ type: "text", text: "Middle" }] },
    { type: "picture", attrs: { id: "picture-1" } },
    { type: "paragraph", content: [{ type: "text", text: "End" }] }
  ] } });
  let state = editor.state;
  assert.equal(moveBlockTo(state, 0, 1), null);
  state = state.apply(moveBlockTo(state, 0, 4)!);
  assert.deepEqual(state.doc.content.content.map((node) => node.type.name), ["paragraph", "picture", "paragraph", "heading"]);
  state = state.apply(moveBlockTo(state, 1, 0)!);
  assert.equal(state.doc.firstChild?.attrs.id, "picture-1");
  assert.equal(state.doc.lastChild?.textContent, "Heading");
  state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, 0)));
  state = state.apply(moveBlockTo(state, 0, 2)!);
  assert.ok(state.selection instanceof NodeSelection);
  assert.equal((state.selection as NodeSelection).node.attrs.id, "picture-1");
  editor.destroy();
});

test("study previews move across text and each other without adding document nodes", () => {
  const entries: StudyEntry[] = [
    { kind: "block", pos: 0, size: 5 },
    { kind: "resource", id: "pdf", pos: 5 },
    { kind: "block", pos: 5, size: 7 },
    { kind: "resource", id: "sheet", pos: 12 }
  ];
  assert.deepEqual(reorderedStudyAnchors(entries, "pdf", 0), [{ id: "pdf", pos: 0 }, { id: "sheet", pos: 12 }]);
  assert.deepEqual(reorderedStudyAnchors(entries, "pdf", 4), [{ id: "sheet", pos: 12 }, { id: "pdf", pos: 12 }]);
  assert.deepEqual(reorderedStudyAnchors(entries, "sheet", 2), [{ id: "pdf", pos: 5 }, { id: "sheet", pos: 5 }]);
  assert.equal(reorderedStudyAnchors(entries, "pdf", 2), null);
});

test("a text block and a study card move across each other in one visible sequence", () => {
  const schema = getSchema(writingExtensions);
  const doc = schema.nodeFromJSON({ type: "doc", content: [
    { type: "paragraph", content: [{ type: "text", text: "First" }] },
    { type: "paragraph", content: [{ type: "text", text: "Second" }] }
  ] });
  let state = EditorState.create({ doc, plugins: [new Plugin<StudyAnchor[]>({
    key: studyWidgetKey,
    state: { init: () => [{ id: "pdf", pos: doc.child(0).nodeSize }], apply: (tr, old) => tr.getMeta(studyWidgetKey) as StudyAnchor[] | undefined ?? old }
  })] });
  const editor = { get state() { return state; }, view: { dispatch: (tr: Transaction) => { state = state.apply(tr); } } } as unknown as Editor;
  const order = () => studyEntries(editor).map((entry) => entry.kind === "resource" ? entry.id : state.doc.nodeAt(entry.pos)?.textContent);
  assert.deepEqual(order(), ["First", "pdf", "Second"]);
  assert.equal(moveVisibleEntry(editor, 0, 2), true);
  assert.deepEqual(order(), ["pdf", "First", "Second"]);
  assert.equal(moveVisibleEntry(editor, 0, 3), true);
  assert.deepEqual(order(), ["First", "Second", "pdf"]);
  assert.equal(moveVisibleEntry(editor, 1, 0), true);
  assert.deepEqual(order(), ["Second", "First", "pdf"]);
  assert.equal(moveVisibleEntry(editor, 0, 0), false);
});

test("pasted plain text keeps stanzas, lines and indentation", () => {
  const text = "The kettle clicks off\n    and for a second the house\n\n\nA little bit of steam,\n\ta little bit of silence";
  const doc = plainTextToDoc(text);
  assert.equal(doc.content?.length, 2);
  assert.equal(docToPlainText(doc), "The kettle clicks off\n    and for a second the house\n\nA little bit of steam,\n\ta little bit of silence");
});

test("Windows line endings and a *** line become stanzas and a scene break", () => {
  const doc = plainTextToDoc("one\r\n\r\n***\r\n\r\ntwo");
  assert.deepEqual(
    doc.content?.map((n) => n.type),
    ["paragraph", "horizontalRule", "paragraph"]
  );
});

test("a line with only spaces between stanzas still separates them", () => {
  assert.equal(plainTextToDoc("a\n   \nb").content?.length, 2);
});

test("Backspace after a blockquote ending with a horizontal rule does not pull the paragraph back in", () => {
  const editor = new Editor({
    extensions: writingExtensions,
    content: {
      type: "doc",
      content: [
        {
          type: "blockquote",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Ok" }] }, { type: "horizontalRule" }]
        },
        { type: "paragraph" }
      ]
    }
  });
  let emptyPos = 0;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "paragraph" && node.content.size === 0) emptyPos = pos + 1;
  });
  editor.commands.setTextSelection(emptyPos);

  const blockquoteExt = editor.extensionManager.extensions.find((e) => e.name === "blockquote");
  const shortcuts = blockquoteExt?.config.addKeyboardShortcuts?.call({
    name: blockquoteExt.name,
    options: blockquoteExt.options,
    storage: blockquoteExt.storage,
    editor,
    type: editor.schema.nodes.blockquote as never,
    parent: undefined
  });
  const handled = shortcuts?.Backspace?.({ editor });
  assert.equal(handled, true);
  assert.equal(editor.state.doc.childCount, 1);
  assert.equal(editor.state.doc.firstChild?.type.name, "blockquote");
  assert.ok(editor.state.selection instanceof NodeSelection);
  assert.equal(editor.state.selection.node.type.name, "horizontalRule");
});
