import { useEffect, useState } from "react";
import { ApiError } from "./api";
import { getCachedPdf, watchPdfInvalidation } from "./pdfCache";

type Result = { file: Blob; url: string; error?: never } | { file?: never; url?: never; error: string };

export function useStoredPdf(writer: string, id: string, enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ writer: string; id: string; attempt: number; result: Result }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let current: { file: Blob; url: string } | undefined;
    const release = () => {
      if (current) URL.revokeObjectURL(current.url);
      current = undefined;
    };
    const unavailable = () => {
      release();
      setLoaded({ writer, id, attempt, result: { error: "This PDF was deleted or is unavailable." } });
    };
    let generation = 0;
    const load = () => {
      const requested = ++generation;
      void getCachedPdf(writer, id, controller.signal).then((file) => {
        if (controller.signal.aborted || requested !== generation) return;
        // A stored file ID is immutable. Revalidation keeps the current URL and PDF worker.
        if (current?.file.size === file.size) return;
        release();
        current = { file, url: URL.createObjectURL(file) };
        setLoaded({ writer, id, attempt, result: current });
      }).catch((problem: unknown) => {
        if (controller.signal.aborted || requested !== generation) return;
        if (problem instanceof ApiError && (problem.status === 404 || problem.status === 403)) {
          unavailable();
        } else {
          release();
          setLoaded({ writer, id, attempt, result: { error: "Couldn’t open this PDF." } });
        }
      });
    };
    const unwatch = watchPdfInvalidation(writer, id, () => { generation++; unavailable(); });
    const onVisible = () => { if (!document.hidden && navigator.onLine) load(); };
    setLoaded(undefined);
    load();
    window.addEventListener("online", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      unwatch();
      window.removeEventListener("online", load);
      document.removeEventListener("visibilitychange", onVisible);
      release();
    };
  }, [writer, id, attempt, enabled]);

  const result = enabled && loaded?.writer === writer && loaded.id === id && loaded.attempt === attempt ? loaded.result : undefined;
  return { file: result?.file, url: result?.url, error: result?.error, retry: () => setAttempt((value) => value + 1) };
}
