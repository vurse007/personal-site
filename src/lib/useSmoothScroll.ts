import Lenis from "lenis";
import { useCallback, useEffect, useRef, type RefObject } from "react";

/**
 * Eases wheel scrolling inside `box` (its first child is the content). Touch
 * scrolling stays the browser's own, and reduced motion turns the easing off.
 * Returns a function that glides to the end.
 */
export function useSmoothScroll(box: RefObject<HTMLElement | null>, active = true) {
  const lenis = useRef<Lenis | null>(null);
  const plain = useRef<HTMLElement | null>(null); // the same box, for when there is no easing

  useEffect(() => {
    const wrapper = box.current;
    plain.current = wrapper;
    const content = wrapper?.firstElementChild;
    if (!active || !wrapper || !content || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const scroller = new Lenis({ wrapper, content, lerp: 0.28, autoRaf: true, autoResize: false });
    // Its own watcher waits for the size to settle, which an answer being written never does.
    const sizes = new ResizeObserver(() => scroller.resize());
    sizes.observe(wrapper);
    sizes.observe(content);
    lenis.current = scroller;
    return () => {
      lenis.current = null;
      sizes.disconnect();
      scroller.destroy();
    };
  }, [box, active]);

  return useCallback(() => {
    if (lenis.current) {
      lenis.current.resize(); // text added just now has not been measured yet
      lenis.current.scrollTo(lenis.current.limit);
    } else {
      plain.current?.scrollTo({ top: plain.current.scrollHeight });
    }
  }, []);
}
