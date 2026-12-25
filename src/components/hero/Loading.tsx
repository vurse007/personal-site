"use client";

import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";

const TILES = [2 / 3, 4 / 3, 4 / 3, 2 / 3]; // width over height

/** Widths of the lines of text, in percent, a list per section. */
const SECTIONS = [
  [96, 88, 60],
  [94, 98, 90, 72],
  [92, 97, 84, 95, 48],
  [90, 96, 66],
];

type Props = { as: "page" | "photos"; children: ReactNode };

/**
 * A skeleton of what is on its way, until there are children to fade in over
 * it. It only shows after a moment, so quick loads don't flash.
 */
export default function Loading({ as, children }: Props) {
  return (
    <div className="grid *:min-w-0 *:[grid-area:1/1]">
      <AnimatePresence>
        {!children && (
          <motion.div
            role="status"
            aria-label="Loading"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { delay: 0.35, duration: 0.4 } }}
            // The page stays whole underneath until the real one has covered it, or the white would dim halfway.
            exit={{ opacity: 0, transition: as === "page" ? { delay: 0.4, duration: 0.1 } : { duration: 0.4 } }}
          >
            {as === "page" ? <Page /> : <Tiles />}
          </motion.div>
        )}
      </AnimatePresence>
      {children}
    </div>
  );
}

/** The light that passes over a block. */
const Shimmer = ({ className }: { className: string }) => (
  <span className={`absolute inset-0 -translate-x-full bg-linear-to-r from-transparent to-transparent motion-safe:animate-shimmer motion-reduce:hidden ${className}`} />
);

function Tiles() {
  return (
    <div className="gap-2.5 split:columns-2">
      {TILES.map((shape, i) => (
        <div key={i} className="relative mb-2.5 break-inside-avoid overflow-hidden rounded-lg bg-white/10" style={{ aspectRatio: shape }}>
          <Shimmer className="via-white/10" />
        </div>
      ))}
    </div>
  );
}

/** White like the page to come, and like the cards in the chat before their preview is drawn. */
function Page() {
  return (
    <div className="relative flex aspect-[8.5/11] flex-col gap-[4%] overflow-hidden rounded-lg bg-white px-[7%] py-[6%]">
      <span className="h-[2.6%] w-[38%] self-center rounded-full bg-black/12" />
      {SECTIONS.map((lines, i) => (
        <span key={i} className="flex flex-col gap-2.5 max-sm:gap-1.5">
          <span className="mb-1 h-3 w-[24%] rounded-full bg-black/12 max-sm:h-2" />
          {lines.map((width, j) => (
            <span key={j} className="h-2 rounded-full bg-black/8 max-sm:h-1" style={{ width: `${width}%` }} />
          ))}
        </span>
      ))}
      <Shimmer className="via-white/80" />
    </div>
  );
}
