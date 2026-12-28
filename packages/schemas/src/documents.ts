import { z } from "zod";
import { SYNC_BINARY_LIMIT } from "./sync.js";

export const PDF_FILE_BYTES = 25 * 1024 * 1024;
export const DOCUMENT_SPACE_BYTES = 200 * 1024 * 1024;

export const pdfName = z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f\x7f/\\]+\.pdf$/iu);
export const documentItem = z.object({
  id: z.string().uuid(),
  name: pdfName,
  bytes: z.number().int().positive().max(PDF_FILE_BYTES)
});
export const documentListItem = documentItem.extend({ createdAt: z.string().datetime(), usedIn: z.number().int().nonnegative().optional() });
export const documentList = z.object({
  items: z.array(documentListItem),
  usedBytes: z.number().int().nonnegative().max(DOCUMENT_SPACE_BYTES)
});
export type DocumentItem = z.infer<typeof documentItem>;

export const STUDY_DOCUMENTS_FIELD = "studyDocuments";

export const studyStrokePoint = z.object({
  x: z.number().finite().min(-100).max(1100),
  y: z.number().finite().min(-100).max(1500)
});

export const studyStroke = z.object({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  width: z.number().finite().positive().max(200),
  points: z.array(studyStrokePoint).min(1).max(2000),
  page: z.number().int().positive().max(10000).optional(),
  kind: z.enum(["pen", "highlight"]).optional(),
  group: z.string().min(1).max(64).optional()
});

export const blockAlignment = z.enum(["left", "center", "right"]);
export type BlockAlignment = z.infer<typeof blockAlignment>;

export const studyDocument = documentItem.extend({
  anchor: z.array(z.number().int().min(0).max(255)).min(1).max(128).optional(),
  order: z.number().int().nonnegative().optional(),
  strokes: z.array(studyStroke).max(2000).optional(),
  alignment: blockAlignment.optional(),
  previewHeight: z.number().int().min(160).max(800).optional(),
  previewWidth: z.number().int().min(50).max(200).optional()
});
export type StudyStroke = z.infer<typeof studyStroke>;
export type StudyDocument = z.infer<typeof studyDocument>;

export const STUDY_SHEETS_FIELD = "studySheets";

export const studySheet = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  anchor: z.array(z.number().int().min(0).max(255)).min(1).max(128).optional(),
  order: z.number().int().nonnegative().optional(),
  alignment: blockAlignment.optional(),
  previewHeight: z.number().int().min(160).max(800).optional(),
  previewWidth: z.number().int().min(50).max(200).optional(),
  // Legacy snapshots stay readable so the original can be recovered.
  scene: z.string().optional()
});
export type StudySheet = z.infer<typeof studySheet>;

export const STUDY_EDITS_FIELD = "studyEdits";
export const STUDY_ATTACHMENT_LIMIT = 64;
export const STUDY_POINT_LIMIT = 25_000;
export const STUDY_FILE_LIMIT = 16;

const elementTypes = [
  "rectangle", "diamond", "ellipse", "line", "arrow", "freedraw", "text",
  "image", "frame", "selection"
] as const;
const raster = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;

function studyImagePixels(source: string): number {
  const match = raster.exec(source);
  if (!match || match[2]!.length % 4) return Infinity;
  const bytes = Uint8Array.from(atob(match[2]!), (byte) => byte.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  if (match[1] === "png") {
    if (bytes.length < 45 || view.getUint32(0) !== 0x89504e47 ||
        view.getUint32(4) !== 0x0d0a1a0a || view.getUint32(8) !== 13 ||
        view.getUint32(12) !== 0x49484452 ||
        view.getUint32(bytes.length - 8) !== 0x49454e44) return Infinity;
    return (view.getUint32(16) * view.getUint32(20)) || Infinity;
  }
  if (bytes.length < 12 || view.getUint16(0) !== 0xffd8 || view.getUint16(bytes.length - 2) !== 0xffd9) return Infinity;
  for (let i = 2; i + 4 < bytes.length;) {
    if (bytes[i++] !== 0xff) return Infinity;
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++]!;
    if (i + 2 >= bytes.length) return Infinity;
    const length = view.getUint16(i);
    if (length < 2 || i + length > bytes.length) return Infinity;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return length >= 8 ? (view.getUint16(i + 3) * view.getUint16(i + 5)) || Infinity : Infinity;
    }
    i += length;
  }
  return Infinity;
}

const sceneElement = z.object({
  id: z.string().min(1).max(128),
  type: z.enum(elementTypes),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite(),
  height: z.number().finite(),
  points: z.array(z.tuple([z.number().finite(), z.number().finite()])).max(STUDY_POINT_LIMIT).optional(),
  text: z.string().max(20_000).optional(),
  link: z.null().optional(),
  fileId: z.string().min(1).max(128).nullable().optional(),
}).passthrough();
const sceneFile = z.object({
  id: z.string().min(1).max(128),
  mimeType: z.enum(["image/png", "image/jpeg"]),
  dataURL: z.string().max(SYNC_BINARY_LIMIT),
}).passthrough();
const scenePayload = z.object({
  elements: z.array(sceneElement).max(2000),
  appState: z.object({
    viewBackgroundColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
    gridModeEnabled: z.boolean().optional(),
  }).optional(),
  files: z.record(z.string().min(1).max(128), sceneFile).optional(),
});

export function inspectStudyScene(raw: string) {
  if (raw.length > SYNC_BINARY_LIMIT) return;
  try {
    const parsed = scenePayload.safeParse(JSON.parse(raw));
    if (!parsed.success) return;
    const files = Object.entries(parsed.data.files ?? {});
    if (files.length > STUDY_FILE_LIMIT) return;
    let pixels = 0;
    for (const [id, file] of files) {
      if (id !== file.id || !file.dataURL.startsWith(`data:${file.mimeType};base64,`)) return;
      pixels += studyImagePixels(file.dataURL);
      if (pixels > 32_000_000) return;
    }
    return { data: parsed.data, pixels };
  } catch {
    return;
  }
}

export function parseStudyScene(raw: string): z.infer<typeof scenePayload> | undefined {
  return inspectStudyScene(raw)?.data;
}

const boundedScene = z.string().refine((raw) => parseStudyScene(raw) !== undefined);
export const studyLayout = studySheet.pick({ alignment: true, anchor: true, order: true, previewHeight: true, previewWidth: true });
export const studyEdit = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("layout"), value: studyLayout }).strict(),
  z.object({ kind: z.literal("scene"), value: boundedScene }).strict(),
  z.object({ kind: z.literal("mark"), order: z.number().int().nonnegative().safe(), value: studyStroke }).strict(),
  z.object({ kind: z.literal("hideMark"), value: z.literal(true) }).strict(),
  z.object({ kind: z.literal("deleted"), value: z.literal(true) }).strict(),
]);
export type StudyEdit = z.infer<typeof studyEdit>;
