import { z } from "zod";
import { documentList } from "./documents.js";
import { pictureListResponse } from "./piece.js";

export const fileLibraryResponse = z.object({
  pictures: pictureListResponse,
  pdfs: documentList
});

export type FileLibraryResponse = z.infer<typeof fileLibraryResponse>;
