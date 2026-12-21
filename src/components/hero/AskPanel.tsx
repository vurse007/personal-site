"use client";

import { useEffect, useRef, useState } from "react";
import { answer, type Segment } from "@/lib/chat";
import ChatWindow, { PromptChip, type Turn } from "./ChatWindow";

type Props = { prompts: readonly string[] };

const WORD_MS = 18; // pace at which an answer is written out

const isPhone = () => window.matchMedia("(max-width: 767px)").matches;
const pause = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Suggested prompts, the "Ask me anything" bar, and the conversation they open. */
export default function AskPanel({ prompts }: Props) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const lastQuestion = useRef<string | undefined>(undefined);
  const nextId = useRef(0);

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
    if (isPhone() && !open) window.scrollTo({ top: 0 }); // the window sits over the tissue
    setOpen(true);
  };

  const ask = async (text: string) => {
    const question = text.trim();
    if (!question) return;
    const id = nextId.current++;
    const previous = lastQuestion.current;
    lastQuestion.current = question;
    setTurns((all) => [...all, { id, question, answer: [] }]);
    show();

    const done: Segment[] = [];
    const write = (segments: Segment[]) =>
      setTurns((all) => all.map((t) => (t.id === id ? { ...t, answer: segments } : t)));
    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    for await (const segment of answer(question, previous)) {
      const pieces = instant ? [] : segment.text.split(/(?<=\s)/);
      let shown = "";
      for (const piece of pieces) {
        shown += piece;
        write([...done, { text: shown, bullet: segment.bullet }]);
        await pause(WORD_MS);
      }
      done.push(segment);
      write([...done]);
    }
  };

  return (
    <div className="flex flex-col gap-10 font-ui">
      <ul
        inert={open}
        className="hero-reveal flex flex-col items-start gap-3"
        style={{ ["--i" as string]: 1 }}
      >
        {prompts.map((prompt) => (
          <li key={prompt}>
            <PromptChip prompt={prompt} onAsk={ask} />
          </li>
        ))}
      </ul>

      <ChatWindow open={open} turns={turns} prompts={prompts} onAsk={ask} onClose={() => setOpen(false)} />

      {/* Visible and usable from first paint, so it skips the hero reveal. A form
          action (not onSubmit) lets React replay a question sent before hydration. */}
      <form
        action={(data) => {
          void ask(String(data.get("question") ?? ""));
        }}
        className="fixed inset-x-4 bottom-[calc(1rem+var(--keyboard,0px))] z-30 flex items-center gap-3 rounded-full border border-white/25 bg-black/60 py-3 pl-4 pr-6 backdrop-blur-xl transition-colors focus-within:border-white/60 md:static md:bg-transparent md:backdrop-blur-none"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- tiny static SVG; filter turns its red fill white */}
        <img src="/kicon.svg" alt="" aria-hidden className="size-7 shrink-0 brightness-0 invert" />
        <input
          name="question"
          autoComplete="off"
          enterKeyHint="send"
          onFocus={() => {
            if (isPhone() || turns.length) show();
          }}
          placeholder="Ask me anything"
          aria-label="Ask me anything"
          className="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-white/50"
        />
      </form>
    </div>
  );
}
