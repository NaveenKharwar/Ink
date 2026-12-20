import { account, documents, pictures, signedInWriter } from "../api";
import type { SeasonSet } from "../seasons";
import { fileNameOf, pictureExtension, saveFile, uniqueNamer, zipOf, type ExportFile } from "./files";
import { toMarkdown } from "./markdown";
import { picturesOf, toExportDoc, type ExportDoc } from "./piece";

export type Progress = { pieces: number; pictures: number; picturesDone: number; pdfs?: number; pdfsDone?: number };
export type ExportResult = { pieces: number; fileName: string; missingPictures: number; pictureListUnavailable: boolean; missingPdfs: number; pdfListUnavailable: boolean };

export function exportDownloadMessage(result: ExportResult): string {
  const missing = result.missingPictures === 1
    ? " 1 picture is missing."
    : result.missingPictures > 1 ? ` ${result.missingPictures} pictures are missing.` : "";
  const unchecked = result.pictureListUnavailable ? " Ink couldn’t check for pictures in your library." : "";
  const pdfs = result.missingPdfs ? " Some PDFs are missing." : "";
  const uncheckedPdfs = result.pdfListUnavailable ? " Ink couldn’t check for saved PDFs." : "";
  const retry = missing || unchecked || pdfs || uncheckedPdfs ? " Try again for a complete copy." : "";
  return `Downloaded ${result.fileName}.${missing}${unchecked}${pdfs}${uncheckedPdfs}${retry}`;
}

const day = (date: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

/**
 * "Download all my writing": one .zip, built here on the device, with a Markdown file for each
 * piece plus pictures and PDFs. The server returns the writer's own files and pieces.
 */
export async function downloadAllWriting(timeZone: string, set: SeasonSet, onProgress: (p: Progress) => void = () => {}): Promise<ExportResult> {
  const writer = await signedInWriter();
  const docs: ExportDoc[] = [];
  let cursor: string | undefined;
  do {
    const page = await account.exportPage(cursor, writer);
    for (const piece of page.items) docs.push(toExportDoc(piece, timeZone, set));
    cursor = page.nextCursor ?? undefined;
    onProgress({ pieces: docs.length, pictures: 0, picturesDone: 0 });
  } while (cursor);

  // Include standalone uploads as well as every picture the exported pieces refer to.
  const library = await pictures.list(writer).catch(() => null);
  const ids = [...new Set([...docs.flatMap(picturesOf), ...(library?.items.map((picture) => picture.id) ?? [])])];
  const pictureFiles = new Map<string, ExportFile>();
  let done = 0;
  for (const id of ids) {
    try {
      const blob = await pictures.get(id, "full", writer);
      pictureFiles.set(id, { path: `pictures/${id}.${pictureExtension(blob.type)}`, data: new Uint8Array(await blob.arrayBuffer()) });
    } catch {
      // Preserve the writing and tell the writer which part of the export is incomplete.
    }
    done += 1;
    onProgress({ pieces: docs.length, pictures: ids.length, picturesDone: done });
  }

  const name = uniqueNamer();
  const folder = `Ink writing ${day(new Date(), timeZone)}`;
  const files: ExportFile[] = docs.map((doc) => ({
    path: `${folder}/${name(fileNameOf(doc, timeZone, "md"))}`,
    data: toMarkdown(doc, timeZone, (id) => pictureFiles.get(id)?.path ?? null)
  }));
  for (const file of pictureFiles.values()) files.push({ ...file, path: `${folder}/${file.path}` });

  const pdfList = await documents.list(writer).catch(() => null);
  const pdfName = uniqueNamer();
  let missingPdfs = 0;
  let pdfsDone = 0;
  const pdfItems = pdfList?.items ?? [];
  for (const item of pdfItems) {
    try {
      const blob = await documents.get(writer, item.id);
      const name = pdfName(item.name.replace(/[\\/:*?"<>|]/g, " ").replace(/^\.+/, ""));
      files.push({ path: folder + "/documents/" + name, data: new Uint8Array(await blob.arrayBuffer()) });
    } catch {
      missingPdfs++;
    }
    onProgress({ pieces: docs.length, pictures: ids.length, picturesDone: done, pdfs: pdfItems.length, pdfsDone: ++pdfsDone });
  }
  const fileName = `${folder}.zip`;
  if (await signedInWriter() !== writer) throw new Error("The signed-in writer changed");
  saveFile(fileName, zipOf(files), "application/zip");
  return { pieces: docs.length, fileName, missingPictures: ids.length - pictureFiles.size, pictureListUnavailable: library === null, missingPdfs, pdfListUnavailable: pdfList === null };
}
