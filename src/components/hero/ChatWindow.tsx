"use client";

import { useEffect, useRef, useState } from "react";
import type { Segment } from "@/lib/chat";
import { fetchNote, noteBlocks, type Block, type Source } from "@/lib/cortex";

export type Turn = { id: number; question: string; answer: Segment[] };

type Props = {
  open: boolean;
  turns: Turn[];
  prompts: readonly string[];
  onAsk: (question: string) => void;
  onClose: () => void;
};

const quiet =
  "text-white/60 transition-colors hover:text-white focus-visible:text-white focus-visible:outline-none focus-visible:underline";

/**
 * The conversation. On phones it is a glass window over the tissue; from md
 * up it fills the right column above the ask bar.
 */
export default function ChatWindow({ open, turns, prompts, onAsk, onClose }: Props) {
  const [note, setNote] = useState<Source | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // follow new text unless the reader has scrolled up

  useEffect(() => {
    const log = logRef.current;
    if (log && pinned.current) log.scrollTop = log.scrollHeight;
  }, [turns, open, note]);

  // A new question always brings the reader back to the conversation.
  const latest = turns.at(-1)?.id;
  const [seen, setSeen] = useState(latest);
  if (latest !== seen) {
    setSeen(latest);
    setNote(null);
  }
  useEffect(() => {
    pinned.current = true;
  }, [latest]);

  if (!open) return null;

  return (
    <section
      aria-label="Chat"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        if (note) setNote(null);
        else onClose();
      }}
      className="fixed inset-x-4 bottom-[calc(5.5rem+var(--keyboard,0px))] top-4 z-20 flex flex-col overflow-hidden rounded-3xl border border-white/20 bg-black/55 px-5 pb-5 pt-4 backdrop-blur-xl md:absolute md:inset-x-0 md:bottom-[8.5rem] md:top-0 md:rounded-none md:border-0 md:bg-black md:px-14 md:pb-0 md:pt-8 md:backdrop-blur-none"
    >
      <div className="flex shrink-0 justify-between pb-4 text-sm">
        {note ? (
          <button type="button" onClick={() => setNote(null)} className={quiet}>
            Back
          </button>
        ) : (
          <span />
        )}
        <button type="button" onClick={onClose} className={quiet}>
          Close
        </button>
      </div>

      {note && <NoteView key={note.path} source={note} />}

      <div
        ref={logRef}
        role="log"
        aria-label="Conversation"
        hidden={!!note}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-width:none]"
      >
        {turns.length === 0 && (
          <ul className="flex flex-col items-start gap-3">
            {prompts.map((p) => (
              <li key={p}>
                <PromptChip prompt={p} onAsk={onAsk} />
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-8">
          {turns.map((turn) => (
            <article key={turn.id} className="flex flex-col gap-3">
              <p className="max-w-[85%] self-end rounded-3xl border border-white/20 px-4 py-1.5 text-[0.92rem] text-white/80 [overflow-wrap:anywhere]">
                {turn.question}
              </p>
              <div className="flex flex-col gap-2.5 text-[0.95rem] leading-relaxed text-white/90">
                {turn.answer.map((s, i) => (
                  <p key={i} className={s.bullet ? "relative pl-4 before:absolute before:left-0 before:content-['–']" : ""}>
                    {s.text}
                    {s.source && <Citation source={s.source} onOpen={setNote} />}
                  </p>
                ))}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function PromptChip({ prompt, onAsk }: { prompt: string; onAsk: (question: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onAsk(prompt)}
      className="rounded-full border border-white/20 px-4 py-1.5 text-left text-[0.92rem] text-white/70 transition-colors hover:border-white/50 hover:text-white focus-visible:border-white/70 focus-visible:text-white focus-visible:outline-none"
    >
      {prompt}
    </button>
  );
}

function Citation({ source, onOpen }: { source: Source; onOpen: (source: Source) => void }) {
  return (
    <button
      type="button"
      title={source.path}
      aria-label={`Open source note: ${source.title}`}
      onClick={() => onOpen(source)}
      className="ml-1.5 inline-block rounded-full border border-white/20 px-2 text-left align-baseline text-[0.72rem] leading-5 text-white/60 transition-colors hover:border-white/50 hover:text-white focus-visible:border-white/70 focus-visible:text-white focus-visible:outline-none"
    >
      {source.title}
    </button>
  );
}

function NoteView({ source }: { source: Source }) {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    fetchNote(source.path).then(
      (note) => !gone && setBlocks(noteBlocks(note.content)),
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [source.path]);

  return (
    <article className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain text-[0.95rem] leading-relaxed text-white/85 [scrollbar-width:none]">
      <header>
        <h2 className="text-lg text-white">{source.title}</h2>
        <p className="text-xs text-white/50 [overflow-wrap:anywhere]">{source.path}</p>
      </header>
      {failed && <p>This note can’t be opened right now.</p>}
      {blocks.map((b, i) =>
        b.kind === "heading" ? (
          <h3 key={i} className="pt-3 text-white">
            {b.text}
          </h3>
        ) : (
          <p key={i} className={b.kind === "bullet" ? "relative pl-4 before:absolute before:left-0 before:content-['–']" : ""}>
            {b.text}
          </p>
        ),
      )}
    </article>
  );
}
