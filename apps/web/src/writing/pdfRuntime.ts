let loading: Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")> | undefined;

export function loadPdfRuntime() {
  return loading ??= Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    typeof window === "undefined" ? undefined : import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]).then(([pdf, worker]) => {
    if (worker) pdf.GlobalWorkerOptions.workerSrc = worker.default;
    return pdf;
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
}
