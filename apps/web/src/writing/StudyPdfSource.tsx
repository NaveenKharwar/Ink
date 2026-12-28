import type { DocumentItem } from "@ink/schemas";
import { useRef, useState } from "react";
import { ApiError, documents } from "../lib/api";
import { preparePdfUpload, PdfUploadError } from "../lib/pdfUpload";
import { uploadPdf } from "../lib/pdfCache";
import { Button } from "../ui/Button";
import { MenuRow } from "../ui/MenuRow";
import { ScreenLoader } from "../ui/Loader";
import { CloseIcon, DocumentIcon } from "./icons";

type Props = {
  writer: string;
  name: string;
  onChoose: (item: DocumentItem) => void;
  onRemove: () => void;
};

type Upload = { file: Blob; item: DocumentItem };

export function PdfSource({ name, writer, onChoose, onRemove }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [retry, setRetry] = useState<Upload>();
  const [choosing, setChoosing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<DocumentItem[]>([]);
  const [error, setError] = useState("");

  const upload = async (selection: Upload | File) => {
    setUploading(true);
    setError("");
    setRetry(undefined);
    let prepared: Upload | undefined;
    try {
      prepared = selection instanceof File ? await preparePdfUpload(selection) : selection;
      await uploadPdf(writer, prepared.item, prepared.file);
      onChoose(prepared.item);
    } catch (problem) {
      if (prepared && (!(problem instanceof ApiError) || problem.status >= 500 || problem.status === 429 || problem.code === "document_space_full")) {
        setRetry(prepared);
      }
      setError(problem instanceof ApiError || problem instanceof PdfUploadError ? problem.message : "Couldn’t upload this PDF. Try again.");
    } finally {
      setUploading(false);
    }
  };

  const load = async () => {
    setChoosing(true);
    setRetry(undefined);
    setLoading(true);
    setError("");
    try {
      setItems((await documents.list(writer)).items);
    } catch {
      setItems([]);
      setError("Couldn’t load your PDFs. Try again.");
    } finally {
      setLoading(false);
    }
  };

  return <div data-study-resource data-block-move-anchor data-study-name={name} className="rounded-lg border border-line bg-surface p-2 font-sans text-ink">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1">
      <div className="flex min-w-0 grow items-center gap-2">
        <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-ground text-ink-muted"><DocumentIcon size={16} /></span>
        <span className="shrink-0 text-sm font-medium">Add a PDF</span>
        <Button aria-label="Remove PDF block" disabled={uploading} onClick={onRemove}
          className="ml-auto flex w-11 items-center justify-center border-0! bg-transparent! px-0! text-ink-muted hover:bg-row-hover!">
          <CloseIcon size={16} />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button look="main" className="px-4 text-sm" busy={uploading} onClick={() => input.current?.click()}>Upload</Button>
        <Button className="border-0! bg-transparent! px-3 text-sm hover:bg-row-hover!" disabled={loading || uploading} onClick={() => {
          if (choosing) { setChoosing(false); setError(""); }
          else void load();
        }} aria-expanded={choosing}>Saved PDFs</Button>
      </div>
    </div>
    <input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(event) => {
      const selected = event.target.files?.[0];
      event.target.value = "";
      if (!selected) return;
      setRetry(undefined);
      setChoosing(false);
      void upload(selected);
    }} />
    {error && <p role="alert" className="px-3 text-sm text-danger">{error}</p>}
    {retry && <Button disabled={uploading} onClick={() => void upload(retry)}>Retry upload</Button>}
    {choosing && <div className="mt-2 max-h-60 overflow-auto border-t border-line pt-1">
      {loading ? <ScreenLoader label="Loading your PDFs" className="min-h-16" /> :
        items.length ? <div role="list" aria-label="Saved PDFs">{items.map((pdf) => <div role="listitem" key={pdf.id}>
          <MenuRow icon={<DocumentIcon size={16} />} onClick={() => onChoose(pdf)}><span className="block truncate">{pdf.name}</span></MenuRow>
        </div>)}</div> : !error && <p className="m-0 px-3 py-2 text-sm text-ink-muted">No saved PDFs. Upload one here or from Files.</p>}
    </div>}
  </div>;
}
