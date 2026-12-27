import {
  EDITOR_FIELD,
  META_FIELD,
  PICTURE_NODE,
  toBase64,
  type EditorNode,
  type PieceCover,
  type PieceStyle,
  type SyncPieceInput
} from "@ink/schemas";
import * as Y from "yjs";
import { COVER_ASPECT } from "../lib/coverLayout";
import { newId } from "../lib/newId";
import type { Scheme } from "../lib/theme";

/** Copyright-free artwork bundled with Ink, matched to the chosen onboarding scheme. */
export const STARTER_IMAGES_BY_SCHEME: Readonly<Record<Scheme, string>> = {
  paper: "/seasons/spring.webp",
  night: "/seasons/monsoon.webp",
  saffron: "/seasons/autumn.webp"
};

export function starterImageForScheme(scheme: Scheme): string {
  return STARTER_IMAGES_BY_SCHEME[scheme];
}

export const STARTER_IMAGE_PATH = STARTER_IMAGES_BY_SCHEME.night;
const WELCOME_COVER_PATH = "/onboarding/welcome-cover.webp";
const FALLBACK_IMAGE_SIZE = { width: 1000, height: 667 };

/** Compute a cover crop rectangle matching Ink's banner aspect ratio (`COVER_ASPECT`). */
export function defaultCoverCrop(width: number, height: number): PieceCover["crop"] {
  const safeW = width > 0 ? width : FALLBACK_IMAGE_SIZE.width;
  const safeH = height > 0 ? height : FALLBACK_IMAGE_SIZE.height;
  const imageAspect = safeW / safeH;
  if (imageAspect <= COVER_ASPECT) {
    const cropHeight = Math.max(0.001, Math.min(100, (imageAspect / COVER_ASPECT) * 100));
    return {
      x: 0,
      y: Math.round(((100 - cropHeight) / 2) * 100) / 100,
      width: 100,
      height: Math.round(cropHeight * 100) / 100
    };
  }
  const cropWidth = Math.max(0.001, Math.min(100, (COVER_ASPECT / imageAspect) * 100));
  return {
    x: Math.round(((100 - cropWidth) / 2) * 100) / 100,
    y: 0,
    width: Math.round(cropWidth * 100) / 100,
    height: 100
  };
}

export type StarterIds = {
  pictureId: string;
  welcomeCoverId: string;
  poemId: string;
  storyId: string;
  noteId: string;
};

export function createStarterIds(makeId: () => string = newId): StarterIds {
  return {
    pictureId: makeId(),
    welcomeCoverId: makeId(),
    poemId: makeId(),
    storyId: makeId(),
    noteId: makeId()
  };
}

export type StarterProgress = {
  percent: number;
  label: string;
};

type StarterPieceSpec = {
  title: string;
  style: PieceStyle;
  content: (pictureId: string) => EditorNode[];
};

const paragraph = (text: string): EditorNode => ({
  type: "paragraph",
  content: [{ type: "text", text }]
});

const stanza = (lines: string[]): EditorNode => ({
  type: "paragraph",
  content: lines.flatMap((line, index) =>
    index === 0 ? [{ type: "text", text: line }] : [{ type: "hardBreak" }, { type: "text", text: line }]
  )
});

const heading = (level: number, text: string): EditorNode => ({
  type: "heading",
  attrs: { level },
  content: [{ type: "text", text }]
});

const italicParagraph = (text: string): EditorNode => ({
  type: "paragraph",
  content: [{ type: "text", text, marks: [{ type: "italic" }] }]
});

export const STARTER_PIECES: Readonly<Record<"poem" | "story" | "note", StarterPieceSpec>> = {
  poem: {
    title: "Last Train Past the Harbour",
    style: "poem",
    content: () => [
      stanza([
        "Rain hammers hard on the carriage glass,",
        "salt wind blowing off the jetty,",
        "a clay cup cooling in both hands",
        "while the harbour lantern turns through mist."
      ]),
      stanza([
        "Down on the pier a ferry horn",
        "calls twice across the rising tide.",
        "Wet ropes creak against the pilings",
        "as fishing boats rock side by side."
      ]),
      stanza([
        "We cross the rusted iron bridge",
        "above the dark monsoon sea,",
        "watching the orange harbour beacon",
        "fade behind the coconut trees."
      ])
    ]
  },
  story: {
    title: "The Ferryman’s Lantern",
    style: "story",
    content: () => [
      paragraph(
        "Every monsoon evening, Harish hung his kerosene lantern on the highest post of the wooden jetty before tying up the ferry. Through thick salt mist and horizontal rain, its orange glow was the only steady point between the dark sea and the coconut trees along the shore."
      ),
      paragraph(
        "On Tuesday the last coastal train slowed along the rusted iron bridge overhead, its carriage windows fogged with rain. A single passenger stepped down the slippery stone stairs to the pier, cradling a clay cup of ginger tea to warm her hands."
      ),
      paragraph(
        "Harish coiled the wet mooring rope twice around the piling and eased the wooden hull beside the step. Fishing boats bobbed side by side in the rising tide, their masts clinking softly as the ferry horn sounded twice across the water."
      ),
      paragraph(
        "Neither of them hurried. They watched the rain settle over the harbour until the squall thinned, then pushed off slowly toward the far breakwater, guided by the turning beacon."
      )
    ]
  },
  note: {
    title: "Welcome to Ink ✍️",
    style: "notes",
    content: (pictureId) => [
      paragraph(
        "Welcome in. I built Ink because writing scatters across notes apps, half-empty docs, and phone drafts, and months later you forget the lines you were proud of. You write here, and Ink quietly keeps track of how your pieces connect."
      ),
      { type: PICTURE_NODE, attrs: { id: pictureId } },
      heading(2, "Writing modes"),
      paragraph(
        "Switch any piece between Poem (lines and stanzas), Story (book-like paragraphs), and Notes (headings, lists, links, and inline pictures). Write in any language, including mixed drafts, and Ink leaves every word untouched."
      ),
      heading(2, "Colours and focus"),
      paragraph(
        "Pick Paper, Night, or Saffron in Profile, or follow your device’s light and dark mode. When you want a quiet sheet with no menus around it, turn on Focus mode."
      ),
      heading(2, "Echoes"),
      paragraph(
        "Echoes stays closed while you write. Open the three-dot mark at the top right to see Related pieces, Forgotten work, and Loose lines. On a wide screen, you can open an older piece beside your draft and read both together."
      ),
      heading(2, "Search"),
      paragraph(
        "Look up exact words (even with a typo or two), or search by the idea you remember from an older draft."
      ),
      heading(2, "Seasons and Noticed"),
      paragraph(
        "All writing groups your archive by season (Now, Spring, Monsoon, and so on) instead of calendar dates. Every so often, Noticed shows a single quiet line when older pieces circle the same thread."
      ),
      heading(2, "Study Space (inside Notes)"),
      paragraph(
        "Type / in any Note to attach a new PDF or pick a saved one from Files, read it inside your note, and mark passages with highlights and pen strokes. You can also drop a rough sheet canvas into a note for diagrams, mind maps, or quick sketches."
      ),
      heading(2, "Covers and Files"),
      paragraph(
        "Add a cover picture across the top of any piece, crop it how you like, and pick a frame style (crisp, mounted, deckled, curve, or vignette). Manage all of your pictures and saved PDFs on the Files page. Removing a PDF from a note keeps the file safe in Files until you delete it there."
      ),
      heading(2, "Offline saving and sync"),
      paragraph(
        "Your writing saves on your device as you type and syncs quietly across your phone and desktop in the background."
      ),
      heading(2, "Accessibility (WCAG 2.2 AA target)"),
      paragraph(
        "Ink targets WCAG 2.2 Level AA, the widely used web accessibility standard. Text and controls stay readable in Paper, Night, and Saffron. Every action works with a keyboard, carries clear labels and visible focus states, and stays reachable without hover-only tricks or hidden shortcuts. Layouts reflow from small phones to wide screens even when you zoom text up, controls are sized for comfortable tapping, and animations soften when your device prefers less motion."
      ),
      italicParagraph(
        "Conformance evaluation is ongoing, so this is a target rather than a finished certificate. If anything feels hard to use with your keyboard, screen reader, or device, tell me through Help improve Ink in Profile."
      ),
      heading(2, "Privacy and ownership"),
      paragraph(
        "Ink leaves your writing alone and skips editing suggestions, streaks, word-count targets, and dashboards. You can keep any single piece out of Ink’s memory whenever you want. Open Profile anytime to download all of your writing (including saved PDFs), or delete your account permanently."
      ),
      heading(2, "💛 A quick note from me"),
      paragraph(
        "I, Naveen, want Ink to feel like a quiet editor’s desk. I write and forget, so I built the tool I wished I had to bring my missing pieces back. I am going to keep strengthening accessibility and adding features that help writers directly. You hold full control over your words and their meaning. Nobody else does, including me."
      ),
      heading(2, "About these three starter pieces"),
      paragraph(
        "The poem, the short story, and this note are only here so your notebook starts with something to explore. Open Echoes, adjust a cover crop, drop a rough sheet into a note with /, or visit Files. Delete any of these three whenever you want."
      ),
      italicParagraph("Happy writing. 🙂"),
      paragraph("Naveen")
    ]
  }
};

function appendEditorNode(parent: Y.XmlFragment | Y.XmlElement, node: EditorNode): void {
  if (node.type === "text") {
    const text = new Y.XmlText();
    parent.insert(parent.length, [text]);
    const attrs: Record<string, unknown> = {};
    for (const mark of node.marks ?? []) {
      attrs[mark.type] = mark.attrs ?? true;
    }
    if (node.text) text.insert(0, node.text, Object.keys(attrs).length ? attrs : undefined);
    return;
  }

  const element = new Y.XmlElement(node.type);
  parent.insert(parent.length, [element]);
  for (const [key, value] of Object.entries(node.attrs ?? {})) {
    if (value !== undefined) element.setAttribute(key, value as string);
  }
  for (const child of node.content ?? []) {
    appendEditorNode(element, child);
  }
}

export function buildStarterDoc(spec: StarterPieceSpec, pictureId: string, cover: PieceCover): Uint8Array {
  const ydoc = new Y.Doc();
  ydoc.transact(() => {
    const meta = ydoc.getMap(META_FIELD);
    meta.set("title", spec.title);
    meta.set("style", spec.style);
    meta.set("cover", cover);

    const fragment = ydoc.getXmlFragment(EDITOR_FIELD);
    for (const node of spec.content(pictureId)) {
      appendEditorNode(fragment, node);
    }
  });
  return Y.encodeStateAsUpdate(ydoc);
}

export type StarterImportDeps = {
  scheme?: Scheme;
  fetchImage?: (imagePath: string) => Promise<Blob>;
  measureImage?: (blob: Blob) => Promise<{ width: number; height: number }>;
  uploadPicture: (file: Blob, id: string) => Promise<{ id: string; uploaded: Promise<void> }>;
  getPreview: (id: string) => string | null;
  syncPiece: (id: string, input: SyncPieceInput) => Promise<unknown>;
};

async function measureBlob(blob: Blob): Promise<{ width: number; height: number }> {
  try {
    if (typeof createImageBitmap === "function") {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    }
  } catch {
    // Fall back to known bundled asset dimensions.
  }
  return FALLBACK_IMAGE_SIZE;
}

export async function importStarterContent(
  ids: StarterIds,
  onProgress: (progress: StarterProgress) => void,
  deps: StarterImportDeps
): Promise<StarterIds> {
  const imagePath = starterImageForScheme(deps.scheme ?? "night");
  const fetchImage =
    deps.fetchImage ??
    (async (path: string) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`Could not load starter image (${response.status})`);
      return response.blob();
    });
  const measureImage = deps.measureImage ?? measureBlob;
  const { uploadPicture, getPreview, syncPiece } = deps;

  onProgress({ percent: 10, label: "Adding cover images…" });
  const [blob, welcomeBlob] = await Promise.all([fetchImage(imagePath), fetchImage(WELCOME_COVER_PATH)]);
  const dimensions = await measureImage(blob);
  async function uploadCover(file: Blob, id: string, crop: PieceCover["crop"], style: PieceCover["style"]): Promise<PieceCover> {
    const uploaded = await uploadPicture(file, id);
    await uploaded.uploaded;
    const preview = getPreview(uploaded.id);
    return { id: uploaded.id, crop, style, ...(preview ? { preview } : {}) };
  }

  const cover = await uploadCover(blob, ids.pictureId, defaultCoverCrop(dimensions.width, dimensions.height), "crisp");
  const welcomeCover = await uploadCover(welcomeBlob, ids.welcomeCoverId, { x: 0, y: 0, width: 100, height: 100 }, "deckled");
  onProgress({ percent: 25, label: "Cover images added" });

  const steps: Array<{ key: "poem" | "story" | "note"; id: string; percent: number; startLabel: string; doneLabel: string }> = [
    { key: "poem", id: ids.poemId, percent: 50, startLabel: "Adding sample poem…", doneLabel: "Sample poem added" },
    { key: "story", id: ids.storyId, percent: 75, startLabel: "Adding sample story…", doneLabel: "Sample story added" },
    { key: "note", id: ids.noteId, percent: 100, startLabel: "Adding guide note…", doneLabel: "Guide note added" }
  ];

  for (const step of steps) {
    onProgress({ percent: step.percent - 15, label: step.startLabel });
    const pieceCover = step.key === "note" ? welcomeCover : cover;
    const update = buildStarterDoc(STARTER_PIECES[step.key], cover.id, pieceCover);
    await syncPiece(step.id, {
      update: toBase64(update),
      stateVector: "AA=="
    });
    onProgress({ percent: step.percent, label: step.doneLabel });
  }

  return { ...ids, pictureId: cover.id, welcomeCoverId: welcomeCover.id };
}
