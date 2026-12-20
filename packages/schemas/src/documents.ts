import { z } from "zod";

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

export const studyDocument = documentItem.extend({
  anchor: z.array(z.number().int().min(0).max(255)).min(1).max(128).optional(),
  order: z.number().int().nonnegative().optional(),
  strokes: z.array(studyStroke).max(2000).optional(),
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
  previewHeight: z.number().int().min(160).max(800).optional(),
  previewWidth: z.number().int().min(50).max(200).optional(),
  scene: z.string().max(4_000_000).optional()
});
export type StudySheet = z.infer<typeof studySheet>;
