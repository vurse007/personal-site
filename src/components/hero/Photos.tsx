"use client";

/* eslint-disable @next/next/no-img-element -- a static export has no image server, and Cortex already sends small copies */
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchPhotos, type Photo } from "@/lib/cortex";
import Masonry from "@/components/reactbits/Masonry";
import { Glyph, control, roundControl } from "./controls";
import Loading from "./Loading";

/** Photos in columns, each in its own shape, so nothing is cropped. */
export function PhotoGrid({ path, onOpen }: { path: string; onOpen: (photos: Photo[], at: number) => void }) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    fetchPhotos(path).then(
      (found) => !gone && setPhotos(found),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [path]);

  const items = useMemo(
    () =>
      (photos ?? []).map(({ name, thumb, full, width, height }, i) => ({
        id: thumb,
        img: full, // the thumbnail is too soft at this size
        width,
        height,
        title: name || undefined,
        alt: name || `Photo ${i + 1}`,
      })),
    [photos],
  );

  if (failed) return <p className="text-[0.95rem] text-white/70">These can’t be opened right now.</p>;
  if (photos?.length === 0) return <p className="text-[0.95rem] text-white/70">There are no photos here yet.</p>;
  return (
    <Loading as="photos">
      {photos && (
        <Masonry
          items={items}
          columnWidth={300} // two across on a laptop, one on a phone
          gap={10}
          radius={8}
          draggable={false}
          lightbox={false} // it covers the chat
          onItemClick={(_, i) => onOpen(photos, i)}
        />
      )}
    </Loading>
  );
}

const SWIPE_PX = 45;

type LargeProps = { photos: Photo[]; at: number; onMove: (at: number) => void; onBack: () => void };

/** One photo as large as the panel allows, with the arrow keys, the buttons or a swipe to go on. */
export function LargePhoto({ photos, at, onMove, onBack }: LargeProps) {
  const photo = photos[at];
  const touch = useRef<{ x: number; y: number } | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => backRef.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return; // typing in the chat
      if (e.key === "ArrowLeft" && at > 0) onMove(at - 1);
      if (e.key === "ArrowRight" && at < photos.length - 1) onMove(at + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [at, photos.length, onMove]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      className="absolute inset-x-0 bottom-0 top-16 flex flex-col gap-3 bg-black/90 px-5 pb-4 backdrop-blur-xl split:px-8"
    >
      <div
        className="relative min-h-0 flex-1 [touch-action:pan-y_pinch-zoom]"
        onTouchStart={({ touches }) => {
          touch.current = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null;
        }}
        onTouchEnd={({ changedTouches }) => {
          const end = changedTouches[0];
          const start = touch.current;
          touch.current = null;
          if (!start) return;
          const across = end.clientX - start.x;
          if (Math.abs(across) < SWIPE_PX || Math.abs(across) < Math.abs(end.clientY - start.y)) return;
          const next = across < 0 ? at + 1 : at - 1;
          if (photos[next]) onMove(next);
        }}
      >
        <AnimatePresence initial={false}>
          <motion.div
            key={photo.full}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="absolute inset-0"
          >
            {/* The thumbnail is already here, so it stands in until the large one is. */}
            <img src={photo.thumb} alt="" className="absolute inset-0 size-full object-contain" />
            <img src={photo.full} alt={photo.name} className="absolute inset-0 size-full object-contain" />
          </motion.div>
        </AnimatePresence>
      </div>
      {/* Equal sides, so the caption sits in the middle. */}
      <footer className="grid shrink-0 grid-cols-[1fr_minmax(0,auto)_1fr] items-center gap-4 text-[0.92rem]">
        <button ref={backRef} type="button" onClick={onBack} className={`${control} justify-self-start px-5`}>
          Back
        </button>
        <p aria-live="polite" className="truncate text-white/70">
          {photo.name || `${at + 1} of ${photos.length}`}
        </p>
        <span className="flex gap-2 justify-self-end">
          <button type="button" aria-label="Previous photo" aria-disabled={at === 0} onClick={() => at > 0 && onMove(at - 1)} className={roundControl}>
            <Glyph name="left" />
          </button>
          <button type="button" aria-label="Next photo" aria-disabled={at === photos.length - 1} onClick={() => at < photos.length - 1 && onMove(at + 1)} className={roundControl}>
            <Glyph name="right" />
          </button>
        </span>
      </footer>
    </motion.div>
  );
}
