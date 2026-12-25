"use client";

import { AnimatePresence } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { answer, isFailure } from "@/lib/chat";
import type { Tag } from "@/lib/cortex";
import type { Exchange } from "@/lib/intent";
import { isStacked } from "@/lib/layout";
import type { Prompt } from "@/lib/profile";
import { loadSpinnerVerbs } from "@/lib/spinnerVerbs";
import { cn } from "@/lib/utils";
import ChatWindow, { PromptList, type Turn } from "./ChatWindow";
import { Glyph, roundControl } from "./controls";
import { revealed } from "./Reveal";
import SourcePanel, { isViewerOpen } from "./SourcePanel";
import { useHint } from "./useHint";

type Props = { prompts: readonly Prompt[] };

const WORD_MS = 18; // pace at which an answer is written out
const MAX_TAGS = 3; // per answer
const REMEMBERED = 2; // exchanges a follow-up can refer back to
const CHIPS_FROM = 4; // place in the entrance, after the icons

const pause = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Suggested prompts, the ask bar, and the conversation they open. */
export default function AskPanel({ prompts }: Props) {
  const bar = revealed(CHIPS_FROM + prompts.length);
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false); // the bar or the chat, ever
  const [typed, setTyped] = useState(false);
  const barRef = useRef<HTMLInputElement>(null);
  const hint = useHint(barRef, used);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [source, setSource] = useState<Tag | null>(null);
  const conversation = useRef<Exchange[]>([]);
  const nextId = useRef(0);
  const opener = useRef<Element | null>(null); // what had the keyboard when the chat opened
  const listRef = useRef<HTMLDivElement>(null);
  const closeSource = useCallback(() => setSource(null), []);

  useEffect(() => void loadSpinnerVerbs(), []);

  // Keep the pinned bar and the chat window above the on-screen keyboard.
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const place = () => {
      const covered = view.scale === 1 ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0;
      document.documentElement.style.setProperty("--keyboard", `${covered}px`);
    };
    view.addEventListener("resize", place);
    view.addEventListener("scroll", place);
    return () => {
      view.removeEventListener("resize", place);
      view.removeEventListener("scroll", place);
    };
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    setSource(null);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !isViewerOpen()) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  // Hand the keyboard back once the chat closes. Not to the bar, which would open it again.
  useEffect(() => {
    if (!open) return;
    const bar = barRef.current;
    const list = listRef.current;
    return () => {
      if (document.activeElement === bar) return;
      const first = [...(list?.querySelectorAll("button") ?? [])].find((b) => b.offsetParent);
      const back = opener.current instanceof HTMLButtonElement ? opener.current : first;
      back?.focus({ preventScroll: true });
    };
  }, [open]);

  const show = () => {
    if (!open) opener.current = document.activeElement;
    if (isStacked() && !open) window.scrollTo({ top: 0 }); // the window sits over the tissue
    setOpen(true);
    setUsed(true);
  };

  const ask = async (input: string) => {
    const question = input.trim();
    if (!question) return;
    const id = nextId.current++;
    const history = conversation.current.slice(-REMEMBERED);
    const exchange: Exchange = { question, answer: "" };
    conversation.current.push(exchange);

    let turn: Turn = { id, question, lines: [], tags: [], waiting: true, done: false, failed: false };
    const update = (change: Partial<Turn>) => {
      turn = { ...turn, ...change };
      const next = turn;
      setTurns((all) => all.map((t) => (t.id === id ? next : t)));
    };
    const first = turn;
    setTurns((all) => [...all, first]);
    show();

    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for await (const { text, link, bullet, continues } of answer(question, history)) {
      const before = continues ? turn.lines.slice(0, -1) : turn.lines;
      const opening = continues ? `${turn.lines.at(-1)!.text} ` : "";
      let shown = "";
      for (const piece of instant ? [text] : text.split(/(?<=\s)/)) {
        shown += piece;
        update({ waiting: false, failed: isFailure(text), lines: [...before, { text: opening + shown, bullet }] });
        if (!instant) await pause(WORD_MS);
      }
      exchange.answer = turn.lines.map((l) => l.text).join(" ");
      const fresh = link && turn.tags.length < MAX_TAGS && !turn.tags.some((t) => t.path === link.path);
      if (fresh) update({ tags: [...turn.tags, link] });
    }
    update({ waiting: false, done: true });
  };

  /** Asks it again in place of the attempt that failed. */
  const retry = ({ id, question }: Turn) => {
    setTurns((all) => all.filter((t) => t.id !== id));
    conversation.current = conversation.current.filter((e) => e.question !== question || !isFailure(e.answer));
    void ask(question);
  };

  return (
    <div className="flex flex-col gap-10 font-ui">
      <div ref={listRef}>
        <PromptList inert={open} prompts={prompts} onAsk={ask} revealFrom={CHIPS_FROM} />
      </div>

      {/* On phones the page scrolls under the pinned bar, so it fades out there. */}
      <div aria-hidden className="pointer-events-none fixed inset-x-0 bottom-0 z-10 h-28 bg-linear-to-t from-black from-40% to-transparent split:hidden" />

      <ChatWindow
        open={open}
        turns={turns}
        prompts={prompts}
        onAsk={ask}
        onRetry={retry}
        onOpenTag={setSource}
        onClose={close}
      />
      <AnimatePresence>{source && <SourcePanel tag={source} onClose={closeSource} />}</AnimatePresence>

      {/* A form action (not onSubmit) lets React replay a question sent before hydration. */}
      <form
        action={(data) => {
          void ask(String(data.get("question") ?? ""));
        }}
        onReset={() => setTyped(false)}
        style={bar.style}
        className={`${bar.className} group fixed inset-x-4 bottom-[calc(1rem+var(--keyboard,0px))] z-30 flex items-center gap-3 rounded-full border border-white/25 bg-black/60 px-6 py-3.5 backdrop-blur-xl transition-colors duration-200 hover:border-white/40 focus-within:border-white! split:static split:bg-transparent split:backdrop-blur-none split:focus-within:bg-white/5`}
      >
        <input
          ref={barRef}
          name="question"
          autoComplete="off"
          enterKeyHint="send"
          onFocus={() => {
            setUsed(true);
            if (isStacked() || turns.length) show();
          }}
          onChange={(e) => setTyped(e.target.value.trim() !== "")}
          placeholder={hint}
          aria-label="Ask anything about Ayush"
          className="min-w-0 flex-1 bg-transparent text-base text-white pointer-coarse:text-[max(1rem,16px)] outline-none transition-colors placeholder:text-white/50 group-focus-within:placeholder:text-white/70"
        />
        {/* Negative margins, so the bar keeps its height. */}
        <button
          type="submit"
          aria-label="Send"
          className={cn(roundControl, "-my-2 -mr-4 pointer-coarse:-my-2.5", !typed && "invisible")}
        >
          <Glyph name="right" />
        </button>
      </form>
    </div>
  );
}
