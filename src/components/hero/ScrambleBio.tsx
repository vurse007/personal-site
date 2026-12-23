"use client";

import { useEffect, useRef } from "react";
import { textProgress } from "@/lib/entrance";
import { pick, standInsFor } from "@/lib/standIns";

const BAND = 46; // letters churning at once, ahead of the settled text
const CHURN_MS = 55;

/**
 * Text that decodes itself: a band of noise runs through it, leaving the real
 * words behind, and reaches the end as the heatmap's intro does. Every word
 * holds its finished width throughout, so the lines never rewrap.
 */
export default function ScrambleBio({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    let cancelled = false;

    const finish = () => {
      el.textContent = text;
      el.dataset.in = "";
    };

    const run = () => {
      if (cancelled) return;
      const standIns = standInsFor(el);
      let count = 0;
      const words = text.split(" ").map((word) => {
        const span = document.createElement("span");
        span.textContent = word;
        const from = count;
        count += word.length;
        return { span, from, letters: [...word].map((ch) => ({ ch, pool: standIns(ch) })), settled: false };
      });
      el.replaceChildren(...words.flatMap(({ span }, i) => (i ? [" ", span] : [span])));
      const widths = words.map(({ span }) => span.getBoundingClientRect().width);
      words.forEach(({ span }, i) => {
        span.style.cssText = `display:inline-block;white-space:nowrap;width:${widths[i]}px`;
        span.textContent = "";
      });
      el.dataset.in = "";

      let start = -1;
      let lastChurn = -Infinity;
      const frame = (now: number) => {
        if (start < 0) start = now;
        const progress = textProgress(now - start);
        if (progress >= 1) return finish();
        if (now - lastChurn >= CHURN_MS) {
          lastChurn = now;
          const front = progress * count;
          for (const word of words) {
            if (word.settled || word.from > front + BAND) continue;
            word.settled = word.from + word.letters.length <= front;
            word.span.textContent = word.letters
              .map(({ ch, pool }, i) => (word.from + i < front ? ch : word.from + i < front + BAND ? pick(pool) : ""))
              .join("") || "\u200b"; // an empty box would drop off the baseline
          }
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };

    // Measure in the real font, not its fallback.
    document.fonts.ready.then(run, run);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      finish();
    };
  }, [text]);

  return (
    <p className={className}>
      <span className="sr-only select-none">{text}</span>
      <span ref={ref} aria-hidden className="reveal-text">
        {text}
      </span>
    </p>
  );
}
