"use client";

import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { revealed } from "./Reveal";
import type { Tag } from "@/lib/cortex";
import type { Prompt } from "@/lib/profile";
import { useSmoothScroll } from "@/lib/useSmoothScroll";
import { cn } from "@/lib/utils";
import ScrambleWord from "./ScrambleWord";
import { Glyph, roundControl } from "./controls";
import TagFan from "./TagFan";
import ThinkingLine from "./ThinkingLine";

export type Turn = {
  id: number;
  question: string;
  lines: { text: string; bullet: boolean }[];
  tags: Tag[];
  waiting: boolean; // until the first word arrives
  done: boolean;
  failed: boolean; // nothing could answer it this time
};

type Props = {
  open: boolean;
  turns: Turn[];
  prompts: readonly Prompt[];
  onAsk: (question: string) => void;
  onRetry: (turn: Turn) => void;
  onOpenTag: (tag: Tag) => void;
  onClose: () => void;
};

const LET_GO_MS = 400; // after the reader pulls away, how long before reaching the end counts as coming back
const EASE = [0.22, 1, 0.36, 1] as const;
const rise = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.35, ease: EASE } };

/**
 * The conversation. On phones it is a glass window over the tissue; beside it,
 * it fills the right column above the ask bar. It stays mounted so that
 * opening it is only a crossfade with the bio.
 */
export default function ChatWindow({ open, turns, prompts, onAsk, onRetry, onOpenTag, onClose }: Props) {
  const logRef = useRef<HTMLDivElement>(null);
  const latestRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pinned = useRef(true); // follow new text unless the reader has scrolled up
  const lastTop = useRef(0);
  const movedUpAt = useRef(-Infinity);
  const scrollToEnd = useSmoothScroll(logRef, open);

  // At once, before the scroll itself: the next word would otherwise pull the reader straight back.
  const letGo = (at: number) => {
    pinned.current = false;
    movedUpAt.current = at;
  };

  const latest = turns.at(-1)?.id;
  useEffect(() => {
    pinned.current = true; // a new question always brings the reader back down
  }, [latest]);
  useEffect(() => {
    if (pinned.current) scrollToEnd(latestRef.current); // a long answer stays at its beginning
  }, [turns, open, scrollToEnd]);

  // The question that opened this is covered now, so the keyboard would be left nowhere.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const at = document.activeElement;
      if (!at || at === document.body || at.closest("[inert]")) closeRef.current?.focus({ preventScroll: true });
    }, 60); // once the fade has begun; it can't be focused while hidden
    return () => window.clearTimeout(timer);
  }, [open, latest]);

  return (
    <MotionConfig reducedMotion="user">
      <section
        aria-label="Chat"
        inert={!open}
        className={cn(
          "fixed inset-x-4 bottom-[calc(5.5rem+var(--keyboard,0px))] top-4 z-20 flex flex-col overflow-hidden rounded-3xl border border-white/20 bg-black/55 px-5 pb-5 pt-4 backdrop-blur-xl transition-[opacity,visibility] duration-300 ease-out split:absolute split:inset-x-0 split:bottom-[8.5rem] split:top-0 split:rounded-none split:border-0 split:bg-black split:px-14 split:pb-0 split:pt-8 split:backdrop-blur-none",
          !open && "invisible opacity-0",
        )}
      >
        <div className="flex shrink-0 justify-end">
          <button ref={closeRef} type="button" aria-label="Close" onClick={onClose} className={roundControl}>
            <Glyph name="close" />
          </button>
        </div>

        <div
          ref={logRef}
          role="log"
          aria-label="Conversation"
          onWheel={(e) => {
            const el = e.currentTarget;
            if (e.deltaY < 0) letGo(e.timeStamp);
            // Heading for the end is enough: more text may arrive before the glide gets there.
            else if (el.scrollHeight - el.scrollTop - el.clientHeight - e.deltaY < 48) pinned.current = true;
          }}
          onTouchMove={(e) => letGo(e.timeStamp)}
          onScroll={(e) => {
            const el = e.currentTarget;
            const left = el.scrollHeight - el.scrollTop - el.clientHeight;
            // Only the reader moves it up; gliding down to new text must not count as leaving the end.
            if (el.scrollTop < lastTop.current && left > 1) pinned.current = false;
            else if (left < 48 && e.timeStamp - movedUpAt.current > LET_GO_MS) pinned.current = true;
            lastTop.current = el.scrollTop;
          }}
          className="-mx-5 min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-5 [scrollbar-width:none] [mask-image:linear-gradient(to_bottom,transparent,black_1.25rem,black_calc(100%-1.25rem),transparent)] split:-mx-10 split:px-10"
        >
          {/* The padding keeps the end of the chat clear of the ask bar; scrolled up, text runs right down to it. */}
          <div className="flex flex-col gap-12 pb-8 split:pb-20">
            {turns.length === 0 && <PromptList prompts={prompts} onAsk={onAsk} />}
            {turns.map((turn) => (
              <article key={turn.id} ref={turn.id === latest ? latestRef : undefined} aria-busy={!turn.done} className="flex flex-col gap-7">
                <motion.p
                  {...rise}
                  className="max-w-[85%] self-end rounded-3xl border border-white/20 px-4 py-1.5 text-[0.92rem] text-white/80 [overflow-wrap:anywhere]"
                >
                  {turn.question}
                </motion.p>
                <Answer turn={turn} onRetry={onRetry} onOpenTag={onOpenTag} />
              </article>
            ))}
          </div>
        </div>
      </section>
    </MotionConfig>
  );
}

const LABEL = /^[A-Z][^:.,–]{2,28}:(?=\s|$)/;

const LABELED = "font-medium text-white";

/** A bullet's opening words, up to their colon, shown in bold so an answer can be skimmed. */
const labelOf = ({ text, bullet }: Turn["lines"][number]) => (bullet && LABEL.exec(text)?.[0]) || "";

/** The thinking line and the answer share one grid cell, so one fades into the other in place. */
function Answer({ turn, onRetry, onOpenTag }: { turn: Turn; onRetry: (turn: Turn) => void; onOpenTag: (tag: Tag) => void }) {
  return (
    <div className="grid min-h-[1.625em] text-[0.95rem] leading-relaxed text-white/90 *:[grid-area:1/1]">
      <AnimatePresence>
        {turn.waiting && (
          <motion.div
            key="thinking"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.35, ease: EASE, delay: 0.1 } }}
            exit={{ opacity: 0, transition: { duration: 0.2 } }}
            className="h-[1.625em]"
          >
            <ThinkingLine />
          </motion.div>
        )}
      </AnimatePresence>
      {turn.lines.length > 0 && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
          className="flex min-w-0 flex-col gap-2.5"
        >
          {turn.lines.map((line, i) => (
            <p key={i} className={line.bullet ? "relative pl-4 before:absolute before:left-0 before:content-['–']" : ""}>
              {turn.done ? (
                <>
                  <span className={LABELED}>{line.text.slice(0, labelOf(line).length)}</span>
                  {line.text.slice(labelOf(line).length)}
                </>
              ) : (
                line.text.split(/(\s+)/).map((word, w, all) => (
                  <span key={w} className={all.slice(0, w + 1).join("").length <= labelOf(line).length ? LABELED : undefined}>
                    {word.trim() ? <ScrambleWord text={word} /> : word}
                  </span>
                ))
              )}
              {!turn.done && i === turn.lines.length - 1 && (
                <span
                  aria-hidden
                  className="absolute ml-0.5 mt-[0.28em] h-[1.05em] w-0.5 bg-white/80 motion-safe:animate-pulse"
                />
              )}
            </p>
          ))}
          {turn.done && turn.failed && (
            <button
              type="button"
              onClick={() => onRetry(turn)}
              className="self-start text-white/70 underline underline-offset-4 transition-colors hover:text-white focus-visible:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-white/70"
            >
              Try again
            </button>
          )}
          {turn.done && turn.tags.length > 0 && <TagFan tags={turn.tags} onOpen={onOpenTag} />}
        </motion.div>
      )}
    </div>
  );
}

type PromptListProps = { prompts: readonly Prompt[]; onAsk: (question: string) => void; inert?: boolean; revealFrom?: number };

export function PromptList({ prompts, onAsk, inert, revealFrom }: PromptListProps) {
  return (
    <ul inert={inert} className="flex flex-col items-start gap-3 transition-opacity duration-300 stacked:inert:opacity-0">
      {prompts.map(({ text, phone }, i) => (
        <li key={text} {...(revealFrom !== undefined && revealed(revealFrom + i))}>
          {phone && (
            <div className="split:hidden">
              <PromptChip prompt={phone} onAsk={onAsk} />
            </div>
          )}
          <div className={phone && "stacked:hidden"}>
            <PromptChip prompt={text} onAsk={onAsk} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function PromptChip({ prompt, onAsk }: { prompt: string; onAsk: (question: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onAsk(prompt)}
      className="rounded-full border border-white/20 px-4 py-1.5 pointer-coarse:py-2.5 text-left text-[0.92rem] text-white/70 transition hover:-translate-y-0.5 hover:border-white/50 hover:text-white focus-visible:border-white/70 focus-visible:text-white focus-visible:outline-none motion-reduce:hover:translate-y-0"
    >
      {prompt}
    </button>
  );
}
