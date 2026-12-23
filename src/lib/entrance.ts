/**
 * The order in which the page arrives: the name and bio unscramble in step with
 * the heatmap's pixel intro, and the icons and chat arrive while the
 * fluorescence sweeps across. The tissue panel reports how far it has got;
 * everything else follows. It also covers most of the chat model's loading.
 */
const TEXT_WAIT_MS = 6000; // if the intro hasn't started by then, the text goes ahead without it…
const TEXT_ALONE_MS = 2500; // …over this long
const ENTER_BY_MS = 14000; // the chat is never held back longer than this

let progress = 0;
let entered = false;
let sweep = 0; // ms the fluorescence takes to sweep in; 0 if it doesn't
const waiting = new Set<() => void>();

/** The tissue panel has mounted: start over. */
export function resetEntrance() {
  progress = 0;
  entered = false;
  sweep = 0;
}

/** How much of the pixel intro has played, 0 to 1. */
export function setIntroProgress(value: number) {
  progress = value;
}

/** How much of the text should have settled, `elapsed` ms after it started scrambling. */
export const textProgress = (elapsed: number) =>
  Math.min(1, Math.max(progress, (elapsed - TEXT_WAIT_MS) / TEXT_ALONE_MS));

/** The fluorescence is starting its sweep of `sweepMs` (or isn't going to sweep): let the rest of the page in. */
export function finishEntrance(sweepMs = 0) {
  if (entered) return;
  sweep = sweepMs;
  progress = 1;
  entered = true;
  for (const run of waiting) run();
  waiting.clear();
}

/** Calls back once the rest of the page may come in, with the length of the sweep to spread it over. Returns a cleanup function. */
export function onEntered(callback: (sweepMs: number) => void) {
  let called = false;
  const run = () => {
    if (called) return;
    called = true;
    callback(sweep);
  };
  // Checked a moment later, as the panel may be about to reset.
  const check = window.setTimeout(() => entered && run());
  const latest = window.setTimeout(run, ENTER_BY_MS);
  waiting.add(run);
  return () => {
    window.clearTimeout(check);
    window.clearTimeout(latest);
    waiting.delete(run);
  };
}
