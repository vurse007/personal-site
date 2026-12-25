"use client";

/* eslint-disable @next/next/no-img-element -- a static export has no image server, and Cortex already sends small copies */
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchPhotos, type Photo } from "@/lib/cortex";
import Masonry from "@/components/reactbits/Masonry";
import { quietButton } from "./ChatWindow";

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
  if (!photos) return null;
  if (!photos.length) return <p className="text-[0.95rem] text-white/70">There are no photos here yet.</p>;
  return (
    <Masonry
      items={items}
      columnWidth={300} // two across on a laptop, one on a phone
      gap={10}
      radius={8}
      draggable={false}
      lightbox={false} // it covers the chat
      onItemClick={(_, i) => onOpen(photos, i)}
    />
  );
}

type LargeProps = { photos: Photo[]; at: number; onMove: (at: number) => void; onBack: () => void };

/** One photo as large as the panel allows, with the arrow keys or buttons to go on. */
export function LargePhoto({ photos, at, onMove, onBack }: LargeProps) {
  const photo = photos[at];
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
      className="absolute inset-x-0 bottom-0 top-[3.25rem] flex flex-col gap-3 bg-black/70 px-5 pb-4 backdrop-blur-xl split:px-8"
    >
      {/* The thumbnail is already here, so it stands in until the large one is. */}
      <div key={photo.full} className="relative min-h-0 flex-1">
        <img src={photo.thumb} alt="" className="absolute inset-0 size-full object-contain" />
        <img src={photo.full} alt={photo.name} className="absolute inset-0 size-full object-contain" />
      </div>
      <footer className="flex shrink-0 items-baseline justify-between gap-4 text-sm">
        <button ref={backRef} type="button" onClick={onBack} className={quietButton}>
          Back
        </button>
        <p aria-live="polite" className="min-w-0 truncate text-white/90">
          {photo.name || `${at + 1} of ${photos.length}`}
        </p>
        <span className="flex gap-4">
          <button type="button" aria-label="Previous photo" disabled={at === 0} onClick={() => onMove(at - 1)} className={`${quietButton} disabled:opacity-30`}>
            ←
          </button>
          <button type="button" aria-label="Next photo" disabled={at === photos.length - 1} onClick={() => onMove(at + 1)} className={`${quietButton} disabled:opacity-30`}>
            →
          </button>
        </span>
      </footer>
    </motion.div>
  );
}
