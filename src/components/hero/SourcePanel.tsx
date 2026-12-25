"use client";

import { MotionConfig, motion } from "motion/react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Photo, Tag } from "@/lib/cortex";
import { openPdf } from "@/lib/pdf";
import { useSmoothScroll } from "@/lib/useSmoothScroll";
import { Glyph, control } from "./controls";
import { LargePhoto, PhotoGrid } from "./Photos";

const MAX_DPR = 2;

/**
 * A file, or a grid of photos, on frosted glass: over the
 * tissue on desktops, with the chat still beside it; full screen on phones.
 */
export default function SourcePanel({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useSmoothScroll(scrollRef);
  /** The photo shown large, over the grid. */
  const [large, setLarge] = useState<{ photos: Photo[]; at: number } | null>(null);
  const showLarge = useCallback((photos: Photo[], at: number) => setLarge({ photos, at }), []);
  const shown = large !== null;
  useEffect(() => closeRef.current?.focus({ preventScroll: true }), [tag.path]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (shown) setLarge(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, onClose]);

  return (
    <MotionConfig reducedMotion="user">
      <motion.section
        aria-label={tag.label}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 10 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-black/25 font-ui text-white backdrop-blur-[6px] backdrop-saturate-150 split:inset-auto split:bottom-6 split:left-6 split:top-[5.25rem] split:w-[calc(60vw-3rem)] split:rounded-3xl split:border split:border-white/25 split:bg-black/5"
      >
        <header className="flex h-16 shrink-0 items-center justify-between gap-6 px-5 text-[0.92rem] split:px-8">
          <h2 className="truncate text-white/90">{tag.label}</h2>
          <button ref={closeRef} type="button" aria-label="Close" onClick={onClose} className={`${control} w-10`}>
            <Glyph name="close" />
          </button>
        </header>
        <div
          ref={scrollRef}
          inert={shown}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 split:px-8 split:pb-8 [scrollbar-color:rgb(255_255_255/0.25)_transparent] [scrollbar-width:thin]"
        >
          <div>
            {tag.kind === "photos" ? (
              <PhotoGrid key={tag.path} path={tag.path} onOpen={showLarge} />
            ) : (
              <Pdf key={tag.path} path={tag.path} />
            )}
          </div>
        </div>
        {large && <LargePhoto {...large} onMove={(at) => setLarge({ ...large, at })} onBack={() => setLarge(null)} />}
      </motion.section>
    </MotionConfig>
  );
}

const Unavailable = () => <p className="text-[0.95rem] text-white/70">This can’t be opened right now.</p>;

/** Drawn with PDF.js because phones don't show PDFs inside a page. */
function Pdf({ path }: { path: string }) {
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; ratio: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    let close = () => {};
    (async () => {
      const task = await openPdf(path);
      close = () => void task.destroy();
      if (gone) return close();
      const pdf = await task.promise;
      const { width, height } = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (!gone) setDoc({ pdf, ratio: width / height });
    })().catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      close();
    };
  }, [path]);

  if (failed) return <Unavailable />;
  if (!doc) return null;
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col gap-4">
      {Array.from({ length: doc.pdf.numPages }, (_, i) => (
        <PdfPage key={i} pdf={doc.pdf} number={i + 1} ratio={doc.ratio} />
      ))}
    </motion.div>
  );
}

/** One page, drawn when it is about to scroll into view. */
function PdfPage({ pdf, number, ratio }: { pdf: PDFDocumentProxy; number: number; ratio: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState("");
  const [shape, setShape] = useState(ratio);

  useEffect(() => {
    const box = ref.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    let cancel = () => {};
    const draw = async () => {
      const page = await pdf.getPage(number);
      const base = page.getViewport({ scale: 1 });
      setShape(base.width / base.height);
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      const viewport = page.getViewport({ scale: (box.clientWidth * dpr) / base.width });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const task = page.render({ canvas, viewport });
      cancel = () => task.cancel();
      await task.promise;
      const { items } = await page.getTextContent();
      setText(items.map((item) => ("str" in item ? item.str : "")).join(" "));
    };
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        seen.disconnect();
        draw().catch(() => {}); // cancelled on close
      },
      { rootMargin: "800px 0px" },
    );
    seen.observe(box);
    return () => {
      seen.disconnect();
      cancel();
    };
  }, [pdf, number]);

  return (
    <div ref={ref} className="relative w-full shrink-0 overflow-hidden rounded-lg bg-white" style={{ aspectRatio: shape }}>
      <canvas ref={canvasRef} aria-hidden className="absolute inset-0 size-full" />
      <p className="sr-only">{text}</p>
    </div>
  );
}
