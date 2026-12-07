import { account, pictures } from "../api";
import type { SeasonSet } from "../seasons";
import { fileNameOf, pictureExtension, saveFile, uniqueNamer, zipOf, type ExportFile } from "./files";
import { toMarkdown } from "./markdown";
import { picturesOf, toExportDoc, type ExportDoc } from "./piece";

export type Progress = { pieces: number; pictures: number; picturesDone: number };
export type ExportResult = { pieces: number; fileName: string; missingPictures: number; pictureListUnavailable: boolean };

export function exportDownloadMessage(result: ExportResult): string {
  const missing = result.missingPictures === 1
    ? " 1 picture is missing."
    : result.missingPictures > 1 ? ` ${result.missingPictures} pictures are missing.` : "";
  const unchecked = result.pictureListUnavailable ? " Ink couldn’t check for pictures in your library." : "";
  const retry = missing || unchecked ? " Try again for a complete copy." : "";
  return `Downloaded ${result.fileName}.${missing}${unchecked}${retry}`;
}

const day = (date: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

/**
 * "Download all my writing": one .zip, built here on the device, with a Markdown file for each
 * piece and a `pictures` folder. The server only hands over the writer's own pieces and pictures,
 * as it does when they are opened; it never makes or keeps a file of the writing.
 */
export async function downloadAllWriting(timeZone: string, set: SeasonSet, onProgress: (p: Progress) => void = () => {}): Promise<ExportResult> {
  const docs: ExportDoc[] = [];
  let cursor: string | undefined;
  do {
    const page = await account.exportPage(cursor);
    for (const piece of page.items) docs.push(toExportDoc(piece, timeZone, set));
    cursor = page.nextCursor ?? undefined;
    onProgress({ pieces: docs.length, pictures: 0, picturesDone: 0 });
  } while (cursor);

  // Include standalone uploads as well as every picture the exported pieces refer to.
  const library = await pictures.list().catch(() => null);
  const ids = [...new Set([...docs.flatMap(picturesOf), ...(library?.items.map((picture) => picture.id) ?? [])])];
  const pictureFiles = new Map<string, ExportFile>();
  let done = 0;
  for (const id of ids) {
    try {
      const blob = await pictures.get(id);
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

  const fileName = `${folder}.zip`;
  saveFile(fileName, zipOf(files), "application/zip");
  return { pieces: docs.length, fileName, missingPictures: ids.length - pictureFiles.size, pictureListUnavailable: library === null };
}
