import { useRef, type ComponentProps } from "react";
import { useNearScreen } from "../lib/useNearScreen";
import { useStoredPdf } from "../lib/useStoredPdf";
import { Button } from "../ui/Button";
import { ScreenLoader } from "../ui/Loader";
import { StudyPdf } from "./StudyPdf";

export function StoredStudyPdf({ writer, id, ...props }: Omit<ComponentProps<typeof StudyPdf>, "url" | "file"> & { writer: string; id: string }) {
  const host = useRef<HTMLDivElement>(null);
  const near = useNearScreen(host, "0px");
  const { file, url, error, retry } = useStoredPdf(writer, id, near || !!props.reader);
  return (
    <div ref={host}>
      {file && url ? <StudyPdf {...props} url={url} file={file} /> : error ? (
        <div className="flex flex-col gap-3 rounded-lg border border-line p-3 font-sans text-sm">
          <p role="alert" className="m-0 wrap-anywhere leading-relaxed select-text">{props.name}. {error}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={retry}>Retry</Button>
            <Button onClick={props.onRemove}>Remove from note</Button>
          </div>
        </div>
      ) : near ? <ScreenLoader label="Opening PDF" className="min-h-36" /> : <div className="min-h-36" />}
    </div>
  );
}
