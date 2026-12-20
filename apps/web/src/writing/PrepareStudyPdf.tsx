import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDF_FILE_BYTES, type DocumentItem } from "@ink/schemas";
import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { uploadPdf } from "../lib/pdfCache";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ScreenLoader } from "../ui/Loader";
import { PdfPage, usePdf } from "./PdfPreview";

type Props = {
  file: File;
  writer: string;
  wide: boolean;
  onClose: () => void;
  onSave: (item: DocumentItem) => void;
};

type Candidate = { file: Blob; item: DocumentItem };
const candidate = (file: Blob, name: string): Candidate => ({ file, item: { id: crypto.randomUUID(), name, bytes: file.size } });

function useObjectUrl(file: Blob) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

export function PrepareStudyPdf(props: Props) {
  const [original] = useState(() => candidate(props.file, props.file.name));
  return <PreparePdfDialog {...props} original={original} />;
}

function PreparePdfDialog({ original, writer, wide, onClose, onSave }: Props & { original: Candidate }) {
  const [result, setResult] = useState<Candidate>();
  const [first, setFirst] = useState("1");
  const [last, setLast] = useState("");
  const [page, setPage] = useState(1);
  const [confirmCompression, setConfirmCompression] = useState(false);
  const [busy, setBusy] = useState<"split" | "compress" | "save">();
  const [problem, setProblem] = useState("");
  const source = usePdf(original.file);
  const count = source.status === "ready" ? source.document.numPages : 0;
  const shown = result ?? original;

  const prepare = async (mode: "split" | "compress") => {
    setProblem("");
    const start = Number(first);
    const end = Number(last || count);
    if (mode === "split" && (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > count)) {
      setProblem("Choose a first and last page between 1 and " + count + ".");
      return;
    }
    setBusy(mode);
    try {
      const { splitPdf, compressPdf } = await import("./preparePdf");
      const bytes = new Uint8Array(await original.file.arrayBuffer());
      const prepared = mode === "split" ? await splitPdf(bytes, start, end) : await compressPdf(bytes);
      if (prepared.byteLength > PDF_FILE_BYTES) {
        setProblem("This copy is over 25 MiB. Try a shorter page range.");
        return;
      }
      if (mode === "compress" && prepared.byteLength >= original.file.size) {
        setProblem("Compression didn’t make this PDF smaller.");
        return;
      }
      const suffix = mode === "split" ? " pages " + start + "-" + end : " compressed";
      const name = original.item.name.slice(0, -4).slice(0, 196 - suffix.length) + suffix + ".pdf";
      setResult(candidate(new Blob([new Uint8Array(prepared)], { type: "application/pdf" }), name));
      setPage(1);
    } catch (error) {
      setProblem(error instanceof RangeError ? error.message : "Couldn’t prepare this PDF. It may be damaged or password-protected.");
    } finally {
      setBusy(undefined);
    }
  };

  const save = async () => {
    if (!result) return;
    setBusy("save");
    setProblem("");
    try {
      await uploadPdf(writer, result.item, result.file);
      onSave(result.item);
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Couldn’t save this PDF. Try again.");
    } finally {
      setBusy(undefined);
    }
  };

  return <Dialog title="Split or compress PDF" native wide={wide} focusTitle onClose={() => { if (!busy) onClose(); }}>
    <div className="min-h-0 flex-1 overflow-auto p-4 font-sans text-sm wide:p-6">
      <p className="break-words font-medium">{shown.item.name}</p>
      {!result && original.file.size > PDF_FILE_BYTES && <p>This PDF is over 25 MiB. Split or compress a copy to add it.</p>}
      {result && <p>{(result.file.size / 1024 / 1024).toFixed(2)} MiB</p>}
      {source.status === "error" && <p role="alert">This PDF couldn’t be opened. It may be damaged or password-protected.</p>}
      {source.status === "loading" && <ScreenLoader label="Opening PDF" className="min-h-24" />}
      {problem && <p role="alert" className="text-danger">{problem}</p>}
      {count > 0 && !result && <>
        <div className="my-4 flex flex-wrap items-end gap-2">
          <label>First page<input className="block w-24 rounded border border-line bg-ground p-2" type="number" min={1} max={count} value={first} onChange={(event) => setFirst(event.target.value)} /></label>
          <label>Last page<input className="block w-24 rounded border border-line bg-ground p-2" type="number" min={1} max={count} value={last} placeholder={String(count)} onChange={(event) => setLast(event.target.value)} /></label>
          <Button busy={busy === "split"} disabled={!!busy} onClick={() => void prepare("split")}>Split PDF</Button>
          <Button disabled={!!busy} onClick={() => setConfirmCompression((value) => !value)} aria-expanded={confirmCompression}>Compress PDF</Button>
        </div>
        <p className="text-ink-muted">Splitting makes a copy of your page range. Check any forms, links and annotations in the copy.</p>
        {confirmCompression && <div className="my-3 rounded border border-line p-3">
          <p>Compression turns each page into an image. You lose selectable text, working forms and links, and editable annotations. Some annotations may disappear and text or images may look less sharp. Your original file stays on your device.</p>
          <Button busy={busy === "compress"} disabled={!!busy} onClick={() => void prepare("compress")}>Make compressed copy</Button>
        </div>}
      </>}
      {result && <Button disabled={!!busy} onClick={() => { setResult(undefined); setProblem(""); setPage(1); }}>Start over</Button>}
      {result && <CandidatePreview key={result.item.id} file={result.file} page={page} onPage={setPage} />}
    </div>
    <div className="flex shrink-0 justify-end gap-2 border-t border-line p-3 font-sans text-sm">
      <Button disabled={!!busy} onClick={onClose}>Cancel</Button>
      {result && <Button look="main" busy={busy === "save"} disabled={!!busy} onClick={() => void save()}>
        Save this copy
      </Button>}
    </div>
  </Dialog>;
}

function CandidatePreview({ file, page, onPage }: { file: Blob; page: number; onPage: (page: number) => void }) {
  const url = useObjectUrl(file);
  const pdf = usePdf(file);
  if (pdf.status === "error") return <p role="alert">This copy couldn’t be previewed.</p>;
  if (pdf.status === "loading") return <ScreenLoader label="Loading preview" className="min-h-24" />;
  return <Preview document={pdf.document} page={page} onPage={onPage} url={url} />;
}

function Preview({ document, page, onPage, url }: { document: PDFDocumentProxy; page: number; onPage: (page: number) => void; url?: string }) {
  const count = document.numPages;
  return <section aria-label="Inspect PDF" className="mt-3">
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous page</Button>
      <span role="status">Page {page} of {count}</span>
      <Button disabled={page >= count} onClick={() => onPage(page + 1)}>Next page</Button>
      {url && <a href={url} download="preview.pdf" className="p-2 text-accent underline">Download preview</a>}
    </div>
    <div className="mx-auto max-w-lg"><PdfPage document={document} number={page} /></div>
  </section>;
}
