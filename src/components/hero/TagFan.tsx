"use client";

/* eslint-disable @next/next/no-img-element -- drawn in the browser, or already small copies from Cortex */
import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { fetchPhotos, type Tag } from "@/lib/cortex";
import { openPdf } from "@/lib/pdf";
import { cn, curly } from "@/lib/utils";

/*
 * The motion follows React Bits' Bounce Cards (reactbits.dev): cards pop in one
 * by one, the one pointed at straightens and grows, and its neighbours make room.
 * Unlike there, only the cards right beside it move.
 */
const TILT = 5; // degrees between neighbouring cards
const PUSH = 20; // px a neighbour moves aside
const LIFT = 4; // px a card rises when pointed at; more and it crowds the answer above
const GROW = 1.05;
const STAGGER = 0.06; // seconds between cards popping in
const MOVE = { type: "spring", stiffness: 210, damping: 21 } as const;
const POP = { type: "spring", stiffness: 170, damping: 13 } as const;
const THUMB_PX = 320; // width the first page is drawn at

const KIND = { file: "PDF", photos: "Photos", page: "Website" } as const;

/** What an answer links to, as a small fan of cards. Choosing one opens it. */
export default function TagFan({ tags, onOpen }: { tags: Tag[]; onOpen: (tag: Tag) => void }) {
  const [chosen, setChosen] = useState(-1);
  const last = tags.length - 1;

  return (
    <ul aria-label="Explore further" className="flex max-w-full px-3 pb-4 pt-5">
      {tags.map((tag, i) => {
        const place = i - last / 2; // 0 in the middle
        const up = chosen === i;
        const beside = chosen >= 0 && Math.abs(i - chosen) === 1;
        const choose = {
          onPointerEnter: (e: React.PointerEvent) => e.pointerType === "mouse" && setChosen(i),
          onPointerLeave: () => setChosen((now) => (now === i ? -1 : now)),
          onFocus: () => setChosen(i),
          onBlur: () => setChosen(-1),
          // The outer cards' zones reach out to their edges.
          className: cn(
            "group/tag absolute inset-0 cursor-pointer text-left outline-none after:absolute after:inset-0",
            i === 0 && "after:-left-3",
            i === last && "after:-right-3",
          ),
        };
        const card = (
          <span className="pointer-events-none absolute left-1/2 top-0 block w-(--card) -translate-x-1/2">
            <motion.span
              initial={{ scale: 0, x: 0, y: 0, rotate: place * TILT }}
              animate={{
                x: beside ? Math.sign(i - chosen) * PUSH : 0,
                y: Math.abs(place) * 4 - (up ? LIFT : 0),
                rotate: up ? 0 : place * TILT || (last === 0 ? -2 : 0),
                scale: up ? GROW : 1,
              }}
              transition={{ ...MOVE, scale: chosen >= 0 ? MOVE : { ...POP, delay: i * STAGGER } }}
              className="block rounded-xl group-focus-visible/tag:outline-2 group-focus-visible/tag:outline-offset-2 group-focus-visible/tag:outline-white"
            >
              <Card tag={tag} up={up} />
            </motion.span>
          </span>
        );
        return (
          // The card moves; this, which is what gets pointed at, does not. Otherwise a card could slide away from the cursor.
          <li
            key={tag.path}
            style={{ zIndex: up ? tags.length : i }}
            className="relative h-(--card) w-32 min-w-0 shrink [--card:min(9rem,29vw)]"
          >
            {tag.kind === "page" ? (
              <a href={tag.path} target="_blank" rel="noreferrer" {...choose}>
                {card}
              </a>
            ) : (
              <button type="button" aria-label={`Open ${tag.label}`} onClick={() => onOpen(tag)} {...choose}>
                {card}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Card({ tag, up }: { tag: Tag; up: boolean }) {
  return (
    <span
      className={cn(
        "flex aspect-square flex-col overflow-hidden rounded-xl border bg-neutral-900 shadow-[0_10px_28px_-10px_rgb(0_0_0/0.9)] transition-colors",
        up ? "border-white/60" : "border-white/25",
      )}
    >
      <span className="relative block min-h-0 flex-1 overflow-hidden">
        {tag.kind === "file" ? <Page path={tag.path} /> : tag.kind === "photos" ? <Folder path={tag.path} up={up} /> : <Site url={tag.path} />}
      </span>
      <span className="flex flex-col gap-0.5 border-t border-white/10 px-2.5 pb-2 pt-1.5 leading-tight max-sm:px-2">
        <span className="truncate text-[max(0.72rem,11.5px)] text-white/90 max-sm:text-[11.5px] max-sm:tracking-[-0.01em]">{tag.kind === "page" ? tag.label.replace(/\s+website$/i, "") : curly(tag.label)}</span>
        <span className="text-[max(0.68rem,11px)] text-white/60">{KIND[tag.kind]}</span>
      </span>
    </span>
  );
}

/** First pages already drawn, by path. */
const drawn = new Map<string, Promise<string>>();

function firstPage(path: string): Promise<string> {
  let image = drawn.get(path);
  if (!image) {
    image = (async () => {
      const task = await openPdf(path);
      try {
        const page = await (await task.promise).getPage(1);
        const canvas = document.createElement("canvas");
        const viewport = page.getViewport({ scale: THUMB_PX / page.getViewport({ scale: 1 }).width });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport }).promise;
        return canvas.toDataURL("image/webp", 0.85);
      } finally {
        void task.destroy();
      }
    })();
    image.catch(() => drawn.delete(path));
    drawn.set(path, image);
  }
  return image;
}

/** What `load` brings back, or null until then, and for good if it fails. */
function useLoaded<T>(load: (path: string) => Promise<T>, path: string): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    let gone = false;
    load(path).then(
      (loaded) => !gone && setValue(loaded),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [load, path]);
  return value;
}

const FadeIn = ({ children }: { children: ReactNode }) => (
  <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }} className="absolute inset-0 block">
    {children}
  </motion.span>
);

/** The top of a document's first page; ruled lines until it is drawn. */
function Page({ path }: { path: string }) {
  const image = useLoaded(firstPage, path);
  return (
    <span className="absolute inset-0 block bg-white">
      <span aria-hidden className="absolute inset-x-3 top-4 flex flex-col gap-2">
        {[55, 100, 92, 100, 78].map((width, i) => (
          <span key={i} className="h-1 rounded-full bg-black/10" style={{ width: `${width}%` }} />
        ))}
      </span>
      {image && (
        <FadeIn>
          <img src={image} alt="" draggable={false} className="size-full object-cover object-top" />
        </FadeIn>
      )}
    </span>
  );
}

/** Photos sticking out of a blue folder like the Mac's, further when pointed at. */
function Folder({ path, up }: { path: string; up: boolean }) {
  const photos = useLoaded(fetchPhotos, path)?.slice(0, 3) ?? [];
  return (
    <span className="absolute inset-0 block bg-gradient-to-b from-neutral-800 to-neutral-900">
      <svg aria-hidden viewBox="0 0 100 80" className="absolute bottom-[8%] left-[18%] w-[64%]">
        <path
          fill="#2f9bdc"
          d="M0 10a7 7 0 0 1 7-7h24c2.6 0 4.5.8 6.2 2.5l3 3C42 10.3 43.8 11 46.4 11H93a7 7 0 0 1 7 7v55a7 7 0 0 1-7 7H7a7 7 0 0 1-7-7z"
        />
      </svg>
      {photos.map((photo, i) => {
        const place = i - (photos.length - 1) / 2;
        return (
          <motion.img
            key={photo.thumb}
            src={photo.thumb}
            alt=""
            draggable={false}
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, x: place * (up ? 16 : 12), y: up ? -5 : 0, rotate: place * (up ? 13 : 7) }}
            transition={{ ...MOVE, delay: up ? 0 : i * 0.04 }}
            className="absolute left-[37%] top-[10%] aspect-[4/5] w-[27%] rounded-[3px] border-2 border-white object-cover shadow-md"
          />
        );
      })}
      <svg aria-hidden viewBox="0 0 100 80" className="absolute bottom-[8%] left-[18%] w-[64%] drop-shadow-[0_-1px_3px_rgb(0_0_0/0.3)]">
        <defs>
          <linearGradient id="folder-front" x2="0" y2="1">
            <stop stopColor="#8ad6fb" />
            <stop offset="1" stopColor="#55b7ee" />
          </linearGradient>
        </defs>
        <rect y="22" width="100" height="58" rx="7" fill="#c4ecff" />
        <rect y="23" width="100" height="57" rx="7" fill="url(#folder-front)" />
      </svg>
    </span>
  );
}

/** A small browser window with the site's address. */
function Site({ url }: { url: string }) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  return (
    <span className="absolute inset-0 flex flex-col bg-gradient-to-br from-neutral-700 to-neutral-900">
      <span aria-hidden className="flex gap-1 border-b border-white/10 bg-white/5 px-2.5 py-2">
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="size-1.5 rounded-full bg-white/30" />
        ))}
      </span>
      <span className="flex flex-1 flex-col items-center justify-center gap-1.5 px-2 text-center">
        <span aria-hidden className="text-2xl leading-none text-white/80 transition-transform duration-300 motion-safe:group-hover/tag:-translate-y-0.5 motion-safe:group-hover/tag:translate-x-0.5">
          ↗
        </span>
        <span className="max-w-full text-[0.62rem] leading-tight text-white/60 [overflow-wrap:anywhere]">{host}</span>
      </span>
    </span>
  );
}
