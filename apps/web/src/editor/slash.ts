import type { PieceStyle } from "@ink/schemas";

export type SlashActionId = "h1" | "h2" | "h3" | "bullets" | "numbers" | "quote" | "scene" | "picture" | "pdf" | "rough-sheet";

export type SlashItem = {
  id: SlashActionId;
  label: string;
  hint: string;
  keywords: string[];
};

const NOTES_ITEMS: SlashItem[] = [
  { id: "h1", label: "Heading 1", hint: "Large heading", keywords: ["h1", "heading", "title"] },
  { id: "h2", label: "Heading 2", hint: "Section heading", keywords: ["h2", "heading", "section"] },
  { id: "h3", label: "Heading 3", hint: "Subheading", keywords: ["h3", "heading", "sub"] },
  { id: "bullets", label: "Bullet list", hint: "Unordered list", keywords: ["bullet", "list", "ul"] },
  { id: "numbers", label: "Numbered list", hint: "Ordered list", keywords: ["number", "ordered", "list", "ol"] },
  { id: "quote", label: "Quote", hint: "Indented italic", keywords: ["quote", "blockquote"] },
  { id: "scene", label: "Scene break", hint: "Centred divider", keywords: ["scene", "break", "divider", "hr"] },
  { id: "picture", label: "Picture", hint: "Add a picture", keywords: ["picture", "image", "photo"] }
];

const STORY_ITEMS: SlashItem[] = [
  { id: "h1", label: "Chapter heading", hint: "Chapter title", keywords: ["chapter", "h1", "heading", "title"] },
  { id: "quote", label: "Quote", hint: "Indented italic", keywords: ["quote", "blockquote"] },
  { id: "scene", label: "Scene break", hint: "Centred divider", keywords: ["scene", "break", "divider", "hr"] }
];

/** Returns the slash-menu items available for a writing style, filtered by query. */
export function slashItemsForStyle(style: PieceStyle, query: string, studyPreview = false): SlashItem[] {
  if (style === "poem") return [];
  const items = style === "notes" && studyPreview ? [...NOTES_ITEMS,
    { id: "pdf" as const, label: "PDF", hint: "Attach a PDF", keywords: ["pdf", "document", "file"] },
    { id: "rough-sheet" as const, label: "Rough sheet", hint: "Draw or write by hand", keywords: ["rough", "canvas", "sketch", "draw"] }
  ] : style === "notes" ? NOTES_ITEMS : STORY_ITEMS;
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.hint.toLowerCase().includes(q) ||
      item.keywords.some((k) => k.includes(q))
  );
}

export type SlashMatch = {
  /** Offset from the start of the textblock where `/` begins. */
  offset: number;
  /** Text typed after `/` up to the cursor. */
  query: string;
};

/**
 * Matches a `/` command trigger at the start of a block or after whitespace,
 * with no whitespace inside the query itself so normal prose with slashes never opens the menu.
 */
export function matchSlashQuery(textBeforeCursor: string): SlashMatch | null {
  const match = /(?:^|\s)(\/([^\s/]*))$/.exec(textBeforeCursor);
  if (!match) return null;
  const full = match[1]!;
  const query = match[2] ?? "";
  return { offset: textBeforeCursor.length - full.length, query };
}
