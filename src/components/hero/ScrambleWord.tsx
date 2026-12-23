import { useEffect, useState } from "react";

const SETTLE_MS = 260; // how long a word churns before it has fully settled
export const CHURN_MS = 35;
/** Letters about as wide as each other, so a word keeps roughly its width while it churns. */
const WIDTHS = ["iljI", "tfr1", "acesvxyzkJ", "bdghnopquL0234567890", "mwMW", "ABCDEFGHKNOPQRSTUVXYZ"];
const standIns = (ch: string) => WIDTHS.find((set) => set.includes(ch)) ?? ch;

/** `text` with everything after the first `settled` letters swapped for noise. */
export const scramble = (text: string, settled: number) =>
  [...text]
    .map((ch, i) => {
      if (i < settled || !/[\p{L}\p{N}]/u.test(ch)) return ch;
      const set = standIns(ch);
      return set[(Math.random() * set.length) | 0];
    })
    .join("");

/**
 * A word that arrives as noise and quickly locks into place, left to right.
 * The real word holds the space from the start, so nothing around it moves.
 */
export default function ScrambleWord({ text }: { text: string }) {
  const [noise, setNoise] = useState<string | null>(() => scramble(text, 0));

  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => {
      const progress = (performance.now() - start) / SETTLE_MS;
      setNoise(progress >= 1 ? null : scramble(text, Math.floor(progress * text.length)));
      if (progress >= 1) window.clearInterval(timer);
    }, CHURN_MS);
    return () => window.clearInterval(timer);
  }, [text]);

  if (noise === null) return text;
  return (
    <span className="relative">
      <span className="opacity-0">{text}</span>
      <span aria-hidden className="absolute left-0 top-0 whitespace-pre leading-[normal]">
        {noise}
      </span>
    </span>
  );
}
