import { useEffect, useState, type RefObject } from "react";
import { onEntered } from "@/lib/entrance";
import { pick } from "@/lib/standIns";
import { loadAnswers } from "@/lib/starters";
import { CHURN_MS, scramble } from "./ScrambleWord";

const PLAIN = "Ask anything about Ayush";
const LEAD = "Ask about ";
const FIRST_MS = 4000; // the plain text holds this long once the bar is in, so it is read first
const HOLD_MS = 4000; // then each suggestion this long
const SETTLE_MS = 420; // time a new suggestion takes to unscramble
const OPENERS = 4; // the first suggestion is one of this many at the top of the list

/** Whether a suggestion fits the bar, which on phones is narrow. */
function fitting(bar: HTMLInputElement) {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return () => true;
  const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(bar);
  ctx.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
  return (name: string) => ctx.measureText(LEAD + name).width <= bar.clientWidth;
}

/** One of the openers, then all the rest in a random order. */
function inTurn(names: string[]): string[] {
  const opener = pick(names.slice(0, OPENERS));
  const rest = names.filter((name) => name !== opener);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [opener, ...rest];
}

/**
 * The ask bar's text, which now and then names something to ask about. The
 * names come from a note in Cortex; without them, or with reduced motion, it
 * keeps still. `stopped` ends it.
 */
export function useHint(bar: RefObject<HTMLInputElement | null>, stopped: boolean): string {
  const [text, setText] = useState(PLAIN);

  useEffect(() => {
    if (stopped || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    let names: string[] = [];
    const show = (turn: number) => {
      const name = names[turn % names.length];
      const start = performance.now();
      const step = () => {
        const progress = Math.min(1, (performance.now() - start) / SETTLE_MS);
        setText(LEAD + scramble(name, Math.floor(progress * name.length)));
        if (progress < 1) timer = window.setTimeout(step, CHURN_MS);
        else if (names.length > 1) timer = window.setTimeout(show, HOLD_MS, turn + 1);
      };
      step();
    };
    let gone = false;
    const cancel = onEntered((sweepMs) => {
      timer = window.setTimeout(async () => {
        const { hints } = await loadAnswers();
        if (gone || !bar.current) return;
        names = inTurn(hints.filter(fitting(bar.current)));
        if (!names[0]) return;
        show(0);
      }, sweepMs + FIRST_MS);
    });
    return () => {
      gone = true;
      cancel();
      window.clearTimeout(timer);
    };
  }, [bar, stopped]);

  return stopped ? PLAIN : text;
}
