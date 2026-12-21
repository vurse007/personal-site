"use client";

import { useEffect, useRef } from "react";

/* ─────────────────────────── Tuning ─────────────────────────── */

const GLYPHS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOCK_EVERY_MS = 190; // one letter locks in roughly this often, left to right
const CHURN_MS = 55; // how often unlocked letters swap to a new random glyph
const SETTLE_MS = 90; // stillness after the last letter before the rest of the hero rises
const WIDTH_TOLERANCE = 0.18; // a stand-in glyph may differ in width by this share…
const MIN_STAND_INS = 5; // …loosened until at least this many glyphs qualify
const RULE_GAP_PX = 9; // underline sits this far below the baseline (clears the y's tail)

/** Tells the hero's `.hero-reveal` blocks they can rise (see globals.css). */
function bootHero() {
  document.documentElement.dataset.heroBooted = "";
}

/**
 * The name arrives as noise: every letter churns through random glyphs and
 * locks into place left to right. Stand-ins are picked from glyphs about as
 * wide as the real letter in this font, so the word barely changes width
 * while it churns. The underline is a separate bar pinned to the finished
 * name's width, so it stays put while the letters churn. When the last
 * letter lands, the rest of the hero rises.
 */
export default function ScrambleName({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const baselineRef = useRef<HTMLSpanElement>(null);
  const ruleRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    const wrap = wrapRef.current;
    if (!el || !wrap) return;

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
    let settleTimer = 0;
    let cancelled = false;

    const finish = () => {
      el.textContent = text;
      el.style.removeProperty("width");
      wrap.style.visibility = "visible";
      settleTimer = window.setTimeout(bootHero, SETTLE_MS);
    };

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }

    const run = () => {
      if (cancelled) return;

      // Glyph widths in the name's own font.
      const cs = getComputedStyle(el);
      const ctx = document.createElement("canvas").getContext("2d");
      const widths = new Map<string, number>();
      if (ctx) {
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        for (const g of GLYPHS) widths.set(g, ctx.measureText(g).width);
      }
      const standIns = (ch: string) => {
        const w = widths.get(ch);
        if (w === undefined) {
          // Unmeasured: same-case glyphs are the closest cheap match.
          return (ch === ch.toUpperCase() ? GLYPHS.slice(26) : GLYPHS.slice(0, 26)).split("");
        }
        let picks: string[] = [];
        for (let tol = WIDTH_TOLERANCE; picks.length < MIN_STAND_INS && tol <= 1; tol *= 1.6) {
          picks = [...GLYPHS].filter((g) => Math.abs((widths.get(g) ?? 0) - w) <= w * tol);
        }
        return picks.length ? picks : GLYPHS.split("");
      };

      // Hold the finished width so leftover drift can't nudge anything.
      el.style.width = `${el.getBoundingClientRect().width}px`;

      const letters = [...text].map((ch, i) =>
        ch === " "
          ? { ch, lockAt: 0, pool: [" "], shown: " " }
          : { ch, lockAt: i * LOCK_EVERY_MS + Math.random() * LOCK_EVERY_MS * 0.9, pool: standIns(ch), shown: "" },
      );
      const end = Math.max(...letters.map((l) => l.lockAt));
      let start = -1;
      let lastChurn = -Infinity;

      const frame = (now: number) => {
        if (start < 0) start = now;
        const t = now - start;
        const churn = t - lastChurn >= CHURN_MS;
        if (churn) lastChurn = t;
        let out = "";
        for (const l of letters) {
          if (t >= l.lockAt) out += l.ch;
          else {
            if (churn || !l.shown) l.shown = l.pool[(Math.random() * l.pool.length) | 0];
            out += l.shown;
          }
        }
        el.textContent = out;
        wrap.style.visibility = "visible";
        if (t >= end) finish();
        else raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };

    // Measure in the real font, not its fallback.
    document.fonts.ready.then(run, run);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
      el.textContent = text;
      el.style.removeProperty("width");
    };
  }, [text]);

  return (
    <>
      <span className="sr-only">{text}</span>
      <span ref={wrapRef} aria-hidden className={`scramble-wait relative inline-block whitespace-nowrap ${className ?? ""}`}>
        <span ref={ref} className="inline-block whitespace-nowrap">
          {text}
        </span>
        <span ref={baselineRef} className="inline-block h-0 w-0" />
        {/* Underline: fixed to the finished name's width, so it doesn't shift during the scramble. */}
        <span ref={ruleRef} className="absolute bottom-0 left-0 h-px w-full bg-white" />
      </span>
    </>
  );
}
