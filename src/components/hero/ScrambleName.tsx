"use client";

import { useEffect, useRef } from "react";
import { textProgress } from "@/lib/entrance";
import { pick, standInsFor } from "@/lib/standIns";

/* ─────────────────────────── Tuning ─────────────────────────── */

const CHURN_MS = 55; // how often unlocked letters swap to a new random glyph
const RULE_GAP_PX = 9; // underline sits this far below the baseline (clears the y's tail)

/**
 * The name arrives as noise: every letter churns through random glyphs about
 * as wide as itself and they lock into place left to right, the last one as
 * the heatmap's intro ends. The underline is a separate bar pinned to the
 * finished name's width, so it stays put while the letters churn.
 */
export default function ScrambleName({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const baselineRef = useRef<HTMLSpanElement>(null);
  const ruleRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    // Park the underline bar RULE_GAP_PX below the text's baseline. The empty
    // inline-block marker sits on the baseline, so its top is the baseline.
    const placeRule = () => {
      const marker = baselineRef.current;
      const rule = ruleRef.current;
      if (marker && rule) rule.style.top = `${marker.offsetTop + RULE_GAP_PX}px`;
    };
    placeRule();
    document.fonts.ready.then(placeRule, () => {});
    let raf = 0;
    let cancelled = false;

    const finish = () => {
      el.textContent = text;
      el.style.removeProperty("width");
    };

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const run = () => {
      if (cancelled) return;

      const standIns = standInsFor(el);

      // Hold the finished width so leftover drift can't nudge anything.
      el.style.width = `${el.getBoundingClientRect().width}px`;

      const letters = [...text].map((ch, i) =>
        ch === " "
          ? { ch, lockAt: 0, pool: [" "], shown: " " }
          : { ch, lockAt: i === text.length - 1 ? 1 : (i + 1 - Math.random() * 0.8) / text.length, pool: standIns(ch), shown: "" },
      );
      el.dataset.in = "";
      let start = -1;
      let lastChurn = -Infinity;

      const frame = (now: number) => {
        if (start < 0) start = now;
        const t = now - start;
        const progress = textProgress(t);
        const churn = t - lastChurn >= CHURN_MS;
        if (churn) lastChurn = t;
        let out = "";
        for (const l of letters) {
          if (progress >= l.lockAt) out += l.ch;
          else {
            if (churn || !l.shown) l.shown = pick(l.pool);
            out += l.shown;
          }
        }
        el.textContent = out;
        if (progress >= 1) finish();
        else raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };

    // Measure in the real font, not its fallback.
    document.fonts.ready.then(run, run);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      el.textContent = text;
      el.style.removeProperty("width");
    };
  }, [text]);

  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden className={`relative inline-block whitespace-nowrap ${className ?? ""}`}>
        <span ref={ref} className="reveal-text inline-block whitespace-nowrap">
          {text}
        </span>
        <span ref={baselineRef} className="inline-block h-0 w-0" />
        {/* Underline: fixed to the finished name's width, so it doesn't shift during the scramble. */}
        <span ref={ruleRef} className="absolute bottom-0 left-0 h-px w-full bg-white" />
      </span>
    </>
  );
}
