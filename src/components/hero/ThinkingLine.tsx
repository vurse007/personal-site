import { useEffect, useState } from "react";
import { randomVerbs } from "@/lib/spinnerVerbs";
import { CHURN_MS, scramble } from "./ScrambleWord";

const HOLD_MS = 1700; // how long a word sits still
const SHIFT_MS = 340; // how long it takes to churn into the next

/** The wait before an answer: random verbs, each churning into the next. */
export default function ThinkingLine() {
  const [verbs] = useState(() => randomVerbs(12));
  const [shown, setShown] = useState(() => scramble(verbs[0], 0));

  useEffect(() => {
    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let timer = 0;
    const shift = (index: number, from: string) => {
      const to = verbs[index % verbs.length];
      const start = performance.now();
      const step = () => {
        const progress = instant ? 1 : Math.min(1, (performance.now() - start) / SHIFT_MS);
        // The length slides from one word to the other while letters lock in from the left.
        const length = Math.round(from.length + (to.length - from.length) * progress);
        const letters = (to + from.slice(to.length)).slice(0, length);
        setShown(progress === 1 ? to : scramble(letters, Math.floor(progress * to.length)));
        if (progress < 1) timer = window.setTimeout(step, CHURN_MS);
        else if (verbs.length > 1) timer = window.setTimeout(() => shift(index + 1, to), HOLD_MS);
      };
      step();
    };
    shift(0, verbs[0]);
    return () => window.clearTimeout(timer);
  }, [verbs]);

  return (
    <output aria-live="polite" className="text-white/60">
      <span className="sr-only">Working on an answer</span>
      <span aria-hidden className="whitespace-pre">
        {shown}
      </span>
    </output>
  );
}
