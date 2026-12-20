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

export const studyDocument = documentItem.extend({
  anchor: z.array(z.number().int().min(0).max(255)).min(1).max(128).optional(),
  order: z.number().int().nonnegative().optional()
});
export type StudyDocument = z.infer<typeof studyDocument>;
