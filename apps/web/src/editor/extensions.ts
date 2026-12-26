import type { PieceStyle } from "@ink/schemas";
import { Extension, InputRule, Mark, mergeAttributes, type Editor } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import { BulletList, ListItem, OrderedList } from "@tiptap/extension-list";
import Blockquote from "@tiptap/extension-blockquote";
import Bold from "@tiptap/extension-bold";
import Document from "@tiptap/extension-document";
import HardBreak from "@tiptap/extension-hard-break";
import Heading from "@tiptap/extension-heading";
import HorizontalRule from "@tiptap/extension-horizontal-rule";
import Italic from "@tiptap/extension-italic";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { Placeholder, TrailingNode } from "@tiptap/extensions";
import { Slice, type Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { plainTextToDoc } from "./paste";
import { Picture } from "./picture";

const INDENT = "\t";
const SPACES_PER_INDENT = 4;

/** Where each line of a textblock starts and ends (lines are split by hard breaks). */
function linesOf(block: PMNode, blockPos: number): Array<{ start: number; end: number }> {
  const lines: Array<{ start: number; end: number }> = [];
  let start = blockPos + 1;
  block.forEach((child, offset) => {
    if (child.type.name === "hardBreak") {
      const at = blockPos + 1 + offset;
      lines.push({ start, end: at });
      start = at + 1;
    }
  });
  lines.push({ start, end: blockPos + 1 + block.content.size });
  return lines;
}

/** Tab / Shift+Tab: add or remove one indent at the start of every selected line on `tr`. */
function shiftLines(state: Editor["state"], tr: Editor["state"]["tr"], direction: 1 | -1): boolean {
  const { from, to } = state.selection;
  const starts: number[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    for (const line of linesOf(node, pos)) if (line.start <= to && line.end >= from) starts.push(line.start);
    return false;
  });
  if (!starts.length) return false;

  // Work from the end so earlier positions stay valid.
  for (const start of starts.reverse()) {
    if (direction === 1) {
      tr.insertText(INDENT, start);
      continue;
    }
    const lead = state.doc.textBetween(start, Math.min(start + SPACES_PER_INDENT, state.doc.content.size), "\n", "\n");
    const remove = lead.startsWith(INDENT) ? 1 : (/^ +/.exec(lead)?.[0].length ?? 0);
    if (remove) tr.delete(start, start + remove);
  }
  return true;
}

/**
 * Enter makes a new line inside the stanza. Enter on an empty line ends the stanza
 * and starts a new one (the empty line is removed).
 */
export function enter(editor: Editor): boolean {
  if (styleOf(editor) === "notes" && editor.isActive("listItem")) {
    const { $from, empty } = editor.state.selection;
    if (empty && $from.parent.type.name === "paragraph" && !$from.parent.content.size) {
      return editor.commands.liftListItem("listItem");
    }
  }
  if (styleOf(editor) === "notes") {
    const { $from, empty } = editor.state.selection;
    if (empty && $from.parent.isTextblock) {
      const before = $from.parent.textBetween(0, $from.parentOffset);
      const match = /(?:^|\s)(https?:\/\/[^\s]+|www\.[^\s]+)$/i.exec(before);
      if (match) {
        const address = match[1];
        const href = /^www\./i.test(address) ? `https://${address}` : address;
        try {
          const url = new URL(href);
          if (url.hostname.includes(".")) {
            const mark = editor.state.schema.marks.link;
            if (mark) editor.view.dispatch(editor.state.tr.addMark($from.pos - address.length, $from.pos, mark.create({ href })));
          }
        } catch { /* Leave invalid addresses as text. */ }
      }
    }
  }
  if (styleOf(editor) !== "poem") return false;
  const { state, view } = editor;
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== "paragraph") return false;

  const paragraph = $from.parent;
  const inQuote = $from.depth > 1 && $from.node(-1).type.name === "blockquote";

  if (paragraph.content.size === 0) {
    // An empty stanza: leave a quote, otherwise don't stack empty stanzas.
    return inQuote ? editor.commands.lift("blockquote") : true;
  }

  const before = $from.nodeBefore;
  const after = $from.nodeAfter;
  const lineIsEmpty = before?.type.name === "hardBreak" && (!after || after.type.name === "hardBreak");
  if (!lineIsEmpty) return editor.commands.setHardBreak();

  const pos = $from.pos;
  const tr = state.tr.delete(pos - 1, pos).split(pos - 1);
  const cursor = pos + 1;
  if (tr.doc.resolve(cursor).nodeAfter?.type.name === "hardBreak") tr.delete(cursor, cursor + 1);
  tr.setSelection(TextSelection.create(tr.doc, cursor)).scrollIntoView();
  view.dispatch(tr);
  return true;
}

/** The piece's writing style, kept on the editor so its keys and input rules can follow it. */
export function styleOf(editor: Editor): PieceStyle | null {
  return editor.storage.stanzaKeys.style;
}

// Tab indents a poem's lines. In a list (Notes) it nests the item instead, which the list's
// own keys do, so it is left to them; in Story and Notes outside lists, Tab moves focus naturally.
function tab(editor: Editor, direction: 1 | -1): boolean {
  if (editor.isEmpty || editor.isActive("listItem")) return false;
  if (styleOf(editor) !== "poem") return false;
  return direction === 1 ? editor.commands.indentLines() : editor.commands.outdentLines();
}

const StanzaKeys = Extension.create<Record<string, never>, { style: PieceStyle | null }>({
  name: "stanzaKeys",
  addStorage() {
    return { style: null };
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        attributes: () => ({ spellcheck: String(styleOf(this.editor) === "notes") }),
      },
    })];
  },
  addKeyboardShortcuts() {
    return {
      Enter: () => enter(this.editor),
      Tab: () => tab(this.editor, 1),
      "Shift-Tab": () => tab(this.editor, -1)
    };
  },
  addCommands() {
    return {
      indentLines:
        () =>
        ({ state, tr }) =>
          shiftLines(state, tr, 1),
      outdentLines:
        () =>
        ({ state, tr }) =>
          shiftLines(state, tr, -1)
    };
  }
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    stanzaKeys: { indentLines: () => ReturnType; outdentLines: () => ReturnType };
  }
  interface Storage {
    stanzaKeys: { style: PieceStyle | null };
  }
}

/** Tells the editor's keys and input rules which style the piece is written in. */
export function setEditorStyle(editor: Editor, style: PieceStyle | null) {
  editor.storage.stanzaKeys.style = style;
  // Refresh decorations (such as the blank-page placeholder) when style changes.
  if (editor.view && !editor.isDestroyed) editor.view.dispatch(editor.state.tr);
}

function stanzaBars(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "paragraph") {
      const cls = [node.textContent.trim() ? "has-text" : "", node.textContent.startsWith("\t") ? "has-tab" : ""].filter(Boolean).join(" ");
      if (cls) decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: cls }));
      return false;
    }
    return true;
  });
  return DecorationSet.create(doc, decorations);
}

/** Marks stanzas that have text, so they get their bar. */
const StanzaBars = Extension.create({
  name: "stanzaBars",
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>("stanzaBars");
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => stanzaBars(state.doc),
          apply: (tr, old) => (tr.docChanged ? stanzaBars(tr.doc) : old)
        },
        props: { decorations: (state) => key.getState(state) }
      })
    ];
  }
});

/**
 * Pasting from other apps uses the plain text, so stanza breaks and indentation survive.
 * Copy and paste inside Ink keeps its own formatting.
 */
const PlainPaste = Extension.create({
  name: "plainPaste",
  addProseMirrorPlugins() {
    const schema = this.editor.schema;
    const toSlice = (text: string) => Slice.maxOpen(schema.nodeFromJSON(plainTextToDoc(text)).content);
    return [
      new Plugin({
        props: {
          clipboardTextParser: (text) => toSlice(text),
          handlePaste: (view, event) => {
            const data = event.clipboardData;
            const html = data?.getData("text/html") ?? "";
            const text = data?.getData("text/plain") ?? "";
            if (!text || html.includes("data-pm-slice")) return false;
            view.dispatch(view.state.tr.replaceSelection(toSlice(text)).scrollIntoView());
            return true;
          }
        }
      })
    ];
  }
});

// Typing "- " or "1. " starts a list only in Notes: in a poem a line may well begin that way.
function onlyInNotes(editor: Editor, rules: InputRule[]): InputRule[] {
  return rules.map(
    (rule) =>
      new InputRule({
        find: rule.find,
        handler: (props) => (styleOf(editor) === "notes" ? rule.handler(props) : null)
      })
  );
}
const NotesBulletList = BulletList.extend({
  addInputRules() {
    return onlyInNotes(this.editor, this.parent?.() ?? []);
  }
});
const NotesOrderedList = OrderedList.extend({
  addInputRules() {
    return onlyInNotes(this.editor, this.parent?.() ?? []);
  }
});

const QuoteBlock = Blockquote.extend({
  addKeyboardShortcuts() {
    const base = this.parent?.() ?? {};
    return {
      ...base,
      Backspace: (props) => {
        const { selection } = this.editor.state;
        const { $from, empty } = selection;
        if (empty && $from.parentOffset === 0 && $from.depth >= 1) {
          const parentDepth = $from.depth - 1;
          const parent = $from.node(parentDepth);
          const index = $from.index(parentDepth);
          if (parent.type !== this.type && index > 0) {
            const previous = parent.child(index - 1);
            const last = previous.lastChild;
            if (previous.type === this.type && last && !last.isTextblock) {
              const lastChildPos = $from.before() - 1 - last.nodeSize;
              const emptyParent = $from.parent.content.size === 0;
              const start = $from.before();
              const end = $from.after();
              return this.editor.commands.command(({ tr, dispatch }) => {
                if (!dispatch) return true;
                if (emptyParent) tr.delete(start, end);
                tr.setSelection(NodeSelection.create(tr.doc, lastChildPos)).scrollIntoView();
                return true;
              });
            }
          }
        }
        return base.Backspace ? base.Backspace(props) : false;
      }
    };
  }
});

// Every style shares one set of nodes, so a piece can change style (and merge across devices)
// without losing anything; what each style offers is decided by its keys, tool bar and look.
// Undo and redo come from the Yjs collaboration extension (it only undoes your own changes).
const TextHighlight = Mark.create({
  name: "highlight",
  inclusive: false,
  addAttributes() {
    return { color: { default: "#e8bd43", parseHTML: (element: HTMLElement) => element.getAttribute("data-color") } };
  },
  parseHTML() { return [{ tag: "mark[data-color]" }]; },
  renderHTML({ HTMLAttributes }) {
    const color = /^#[0-9a-f]{6}$/i.test(HTMLAttributes.color) ? HTMLAttributes.color : "#e8bd43";
    return ["mark", mergeAttributes({ "data-color": color, style: `background-color: ${color}; color: #171717` }), 0];
  }
});

export const writingExtensions = [
  Document,
  Paragraph,
  Text,
  HardBreak,
  Bold,
  Italic,
  TextHighlight,
  Heading.configure({ levels: [1, 2, 3] }),
  QuoteBlock,
  HorizontalRule,
  NotesBulletList,
  NotesOrderedList,
  ListItem,
  Link.configure({ openOnClick: false, autolink: false, linkOnPaste: false, defaultProtocol: "https" }),
  // Pictures (Notes); before PlainPaste so a pasted picture isn't taken as text.
  Picture,
  TrailingNode,
  Placeholder.configure({
    placeholder: ({ editor }) => {
      const style = styleOf(editor);
      if (!style) return "";
      return style === "poem" ? "Start writing…" : "Start writing, or type / for tools…";
    }
  }),
  StanzaKeys,
  StanzaBars,
  PlainPaste
];
