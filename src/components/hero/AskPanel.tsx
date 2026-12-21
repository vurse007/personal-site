"use client";

import { useRef, useState } from "react";

type Props = { prompts: readonly string[] };

/**
 * Suggested prompts + the "Ask me anything" bar. Not wired to a model yet:
 * clicking a chip fills the bar, submitting does nothing for now. Once
 * replies exist, call setVeilThinking() to send waves across the hero.
 */
export default function AskPanel({ prompts }: Props) {
  const [question, setQuestion] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex flex-col gap-10 font-ui">
      <ul className="hero-reveal flex flex-col items-start gap-3" style={{ ["--i" as string]: 1 }}>
        {prompts.map((prompt) => (
          <li key={prompt}>
            <button
              type="button"
              onClick={() => {
                setQuestion(prompt);
                inputRef.current?.focus();
              }}
              className="rounded-full border border-white/20 px-4 py-1.5 text-left text-[0.92rem] text-white/70 transition-colors hover:border-white/50 hover:text-white focus-visible:border-white/70 focus-visible:text-white focus-visible:outline-none"
            >
              {prompt}
            </button>
          </li>
        ))}
      </ul>

      <form
        onSubmit={(e) => e.preventDefault()}
        className="hero-reveal flex items-center gap-3 rounded-full border border-white/25 py-3 pl-4 pr-6 transition-colors focus-within:border-white/60"
        style={{ ["--i" as string]: 2 }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- tiny static SVG; filter turns its red fill white */}
        <img src="/kicon.svg" alt="" aria-hidden className="size-7 shrink-0 brightness-0 invert" />
        <input
          ref={inputRef}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask me anything"
          aria-label="Ask me anything"
          className="min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-white/50"
        />
      </form>
    </div>
  );
}
