import { useEffect, useRef, useState } from "react";
import { useNearScreen } from "../lib/useNearScreen";
import { Skeleton } from "../ui/Skeleton";
import { DocumentIcon } from "./icons";
import { FileThumbnail } from "./PictureTile";
import type { PdfThumbnailCache } from "./pdfThumbnails";

export function PdfTileThumbnail({ cache, id, compact }: { cache: PdfThumbnailCache; id: string; compact?: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  const near = useNearScreen(host);
  const [result, setResult] = useState<{ cache: PdfThumbnailCache; id: string; source: string | null }>();
  const source = result?.cache === cache && result.id === id ? result.source : cache.peek(id);

  useEffect(() => {
    if (!near) return;
    let active = true;
    void cache.load(id).then(
      (source) => { if (active) setResult({ cache, id, source }); },
      () => { if (active) setResult({ cache, id, source: null }); }
    );
    return () => { active = false; };
  }, [near, cache, id]);

  return <FileThumbnail host={host} source={source} kind="PDF" compact={compact} hoverScale={!compact}
    fallback={source === null ? <DocumentIcon size={compact ? 18 : 26} />
      : <Skeleton className="h-full w-full rounded-none" />} />;
}
