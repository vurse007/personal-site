"use client";

import { AnimatePresence } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { answer } from "@/lib/chat";
import type { Tag } from "@/lib/cortex";
import type { Exchange } from "@/lib/intent";
import { isStacked } from "@/lib/layout";
import type { Prompt } from "@/lib/profile";
import { loadSpinnerVerbs } from "@/lib/spinnerVerbs";
import ChatWindow, { PromptList, type Turn } from "./ChatWindow";
import { revealed } from "./Reveal";
import SourcePanel from "./SourcePanel";
import { useHint } from "./useHint";

type Props = { prompts: readonly Prompt[] };

const WORD_MS = 18; // pace at which an answer is written out
const MAX_TAGS = 3; // per answer
const REMEMBERED = 2; // exchanges a follow-up can refer back to
const CHIPS_FROM = 4; // place in the entrance, after the icons

const pause = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Suggested prompts, the "Ask me anything" bar, and the conversation they open. */
export default function AskPanel({ prompts }: Props) {
  const bar = revealed(CHIPS_FROM + prompts.length);
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false); // the bar or the chat, ever
  const barRef = useRef<HTMLInputElement>(null);
  const hint = useHint(barRef, used);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [source, setSource] = useState<Tag | null>(null);
  const conversation = useRef<Exchange[]>([]);
  const nextId = useRef(0);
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

  const show = () => {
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

    let turn: Turn = { id, question, lines: [], tags: [], waiting: true, done: false };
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
        update({ waiting: false, lines: [...before, { text: opening + shown, bullet }] });
        if (!instant) await pause(WORD_MS);
      }
      exchange.answer = turn.lines.map((l) => l.text).join(" ");
      const fresh = link && turn.tags.length < MAX_TAGS && !turn.tags.some((t) => t.path === link.path);
      if (fresh) update({ tags: [...turn.tags, link] });
    }
    update({ waiting: false, done: true });
  };

  return (
    <div className="flex flex-col gap-10 font-ui">
      <PromptList inert={open} prompts={prompts} onAsk={ask} revealFrom={CHIPS_FROM} />

      <ChatWindow
        open={open}
        turns={turns}
        prompts={prompts}
        onAsk={ask}
        onOpenTag={setSource}
        onClose={() => {
          setOpen(false);
          setSource(null);
        }}
      />
      <AnimatePresence>{source && <SourcePanel tag={source} onClose={closeSource} />}</AnimatePresence>

      {/* A form action (not onSubmit) lets React replay a question sent before hydration. */}
      <form
        action={(data) => {
          void ask(String(data.get("question") ?? ""));
        }}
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
          placeholder={hint}
          aria-label="Ask me anything"
          className="min-w-0 flex-1 bg-transparent text-base text-white pointer-coarse:text-[max(1rem,16px)] outline-none transition-colors placeholder:text-white/50 group-focus-within:placeholder:text-white/70"
        />
      </form>
    </div>
  );
}
