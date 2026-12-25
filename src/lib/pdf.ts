import type { PDFWorker } from "pdfjs-dist";
import { fetchFile } from "./cortex";

/** One reader for every file. PDF.js would otherwise shut it down with the first file closed, along with any other still open. */
let reader: PDFWorker | undefined;

/** Opens a PDF from Cortex. Its bytes and the reader are only downloaded when first needed. */
export async function openPdf(path: string) {
  // The legacy build also runs in browsers a few versions old.
  const [pdfjs, data] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), fetchFile(path)]);
  reader ??= pdfjs.PDFWorker.create({
    port: new Worker(new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url), { type: "module" }),
  });
  return pdfjs.getDocument({ data: data.slice(0), worker: reader }); // PDF.js takes ownership of what it is given
}
