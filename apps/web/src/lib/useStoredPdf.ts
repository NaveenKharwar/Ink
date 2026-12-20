import { useEffect, useState } from "react";
import { ApiError } from "./api";
import { getCachedPdf } from "./pdfCache";

type Result = { file: Blob; url: string; error?: never } | { file?: never; url?: never; error: string };

export function useStoredPdf(writer: string, id: string) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ writer: string; id: string; attempt: number; result: Result }>();
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setLoaded(undefined);
    void getCachedPdf(writer, id, controller.signal).then((file) => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(file);
      setLoaded({ writer, id, attempt, result: { file, url: objectUrl } });
    }).catch((problem: unknown) => {
      if (controller.signal.aborted) return;
      const error = problem instanceof ApiError && problem.status === 404
        ? "This PDF was deleted or is unavailable."
        : "Couldn’t open this PDF.";
      setLoaded({ writer, id, attempt, result: { error } });
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [writer, id, attempt]);

  const result = loaded?.writer === writer && loaded.id === id && loaded.attempt === attempt ? loaded.result : undefined;
  return { file: result?.file, url: result?.url, error: result?.error, retry: () => setAttempt((value) => value + 1) };
}
