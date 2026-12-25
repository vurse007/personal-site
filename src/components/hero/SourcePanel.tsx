"use client";

import { MotionConfig, motion } from "motion/react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchFile, type Photo, type Tag } from "@/lib/cortex";
import { isStacked } from "@/lib/layout";
import { openPdf } from "@/lib/pdf";
import { isResume } from "@/lib/retrieval";
import { useSmoothScroll } from "@/lib/useSmoothScroll";
import { curly } from "@/lib/utils";
import { Glyph, roundControl } from "./controls";
import Loading from "./Loading";
import { LargePhoto, PhotoGrid } from "./Photos";

const MAX_DPR = 2;

/** Closes the viewer that is open, if any. There is one at a time, whether an icon or the chat opened it. */
let closeOpen: (() => void) | null = null;
export const isViewerOpen = () => closeOpen !== null;

/** Saves a file under its own name. The viewer already has it, so nothing is fetched twice. */
async function save(path: string) {
  const url = URL.createObjectURL(new Blob([await fetchFile(path)], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = path.split("/").at(-1)!;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000); // some browsers read it a little later
}

/**
 * A file, or a grid of photos, on frosted glass: over the
 * tissue on desktops, with the chat still beside it; full screen on phones.
 */
export default function SourcePanel({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useSmoothScroll(scrollRef);
  /** The photo shown large, over the grid. */
  const [large, setLarge] = useState<{ photos: Photo[]; at: number; opener: Element | null } | null>(null);
  const showLarge = useCallback((photos: Photo[], at: number) => setLarge({ photos, at, opener: document.activeElement }), []);
  const shown = large !== null;
  const opener = large?.opener;
  const stacked = isStacked(); // full screen then, over everything else

  // Before the focus moves in below. Goes back unless the reader has moved on by themselves.
  useEffect(() => {
    const before = document.activeElement;
    return () => {
      if (before instanceof HTMLElement && document.activeElement === document.body) before.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => closeRef.current?.focus({ preventScroll: true }), [tag.path]);
  useEffect(() => {
    if (opener instanceof HTMLElement) return () => opener.focus({ preventScroll: true });
  }, [opener]);
  useEffect(() => {
    closeOpen?.();
    closeOpen = onClose;
    return () => {
      if (closeOpen === onClose) closeOpen = null;
    };
  }, [onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || closeOpen !== onClose) return;
      e.preventDefault(); // one press, one layer
      if (shown) setLarge(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, onClose]);

  return (
    <MotionConfig reducedMotion="user">
      <motion.section
        role="dialog"
        aria-modal={stacked || undefined}
        aria-label={curly(tag.label)}
        onKeyDown={(e) => {
          if (e.key !== "Tab" || !isStacked()) return;
          const stops = [...e.currentTarget.querySelectorAll<HTMLElement>("button, [tabindex='0']")].filter((el) => !el.closest("[inert]"));
          const from = e.shiftKey ? stops[0] : stops.at(-1);
          if (document.activeElement !== from) return;
          e.preventDefault();
          (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
        }}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 10 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-black/25 font-ui text-white backdrop-blur-[6px] backdrop-saturate-150 split:inset-auto split:bottom-6 split:left-6 split:top-[5.25rem] split:w-[calc(60vw-3rem)] split:rounded-3xl split:border split:border-white/25 split:bg-black/5"
      >
        <header className="flex h-16 shrink-0 items-center justify-between gap-6 px-5 text-[0.92rem] split:px-8">
          <h2 className="truncate text-white/90">{curly(tag.label)}</h2>
          <span className="flex gap-2">
            {tag.kind === "file" && isResume(tag.path) && (
              <button
                type="button"
                aria-label="Download resume"
                title="Download resume"
                onClick={() => void save(tag.path).catch(() => {})} // the viewer says so when it can't be opened
                className={roundControl}
              >
                <Glyph name="download" />
              </button>
            )}
            <button ref={closeRef} type="button" aria-label="Close" onClick={onClose} className={roundControl}>
              <Glyph name="close" />
            </button>
          </span>
        </header>
        <div
          ref={scrollRef}
          inert={shown}
          {...(tag.kind === "file" && { tabIndex: 0, role: "group", "aria-label": "Pages" })}
          className="min-h-0 outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/70 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 split:px-8 split:pb-8 [scrollbar-color:rgb(255_255_255/0.25)_transparent] [scrollbar-width:thin]"
        >
          <div>
            {tag.kind === "photos" ? (
              <PhotoGrid key={tag.path} path={tag.path} onOpen={showLarge} />
            ) : (
              <Pdf key={tag.path} path={tag.path} />
            )}
          </div>
        </div>
        {large && <LargePhoto photos={large.photos} at={large.at} onMove={(at) => setLarge({ ...large, at })} onBack={() => setLarge(null)} />}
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
  return (
    <Loading as="page">
      {doc && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }} className="flex flex-col gap-4">
          {Array.from({ length: doc.pdf.numPages }, (_, i) => (
            <PdfPage key={i} pdf={doc.pdf} number={i + 1} ratio={doc.ratio} />
          ))}
        </motion.div>
      )}
    </Loading>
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
