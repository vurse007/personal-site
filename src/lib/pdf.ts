import { fetchFile } from "./cortex";

/** Opens a PDF from Cortex. Its bytes and the reader are only downloaded when first needed. */
export async function openPdf(path: string) {
  // The legacy build also runs in browsers a few versions old.
  const [pdfjs, data] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), fetchFile(path)]);
  if (typeof Worker !== "undefined") {
    pdfjs.GlobalWorkerOptions.workerPort ??= new Worker(
      new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url),
      { type: "module" },
    );
  }
  return pdfjs.getDocument({ data: data.slice(0) }); // PDF.js takes ownership of what it is given
}
